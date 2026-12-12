import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import type { InboundMessage } from '../../src/integrations/whatsapp'
import { watchUnansweredTurns } from '../../src/jobs/automations'
import { serializeInbound } from '../../src/modules/messaging/pipeline'
import { RETRY_NOTE } from '../../src/modules/messaging/pipeline/reply'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * Garantía de respuesta: si el turno de un mensaje del cliente se perdió (reinicio, trabajo
 * caído), el vigilante lo reintenta UNA vez por el mismo camino del pipeline; si vuelve a fallar,
 * avisa al equipo («Fallas de la IA») y deja el chat escalado. Nunca con la IA en pausa.
 */

const CLIENT = '+573006665544'
const provider = fakeProvider('evolution')
const ai = fakeAi()
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `WD-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: null,
    timestamp: new Date(),
  }
}

/** Llega el mensaje, pero su turno de respuesta se pierde (la cola lo descarta). */
async function receiveAndLoseTurn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  t.queue.clear()
}

async function conversationId(): Promise<string> {
  const [row] = await t.admin<{ id: string }[]>`
    select id from public.conversations where tenant_id = ${A.tenantId} limit 1`
  if (!row) throw new Error('sin conversación')
  return row.id
}

/** Reloj a `seconds` del último mensaje del cliente. */
async function clockAt(seconds: number) {
  const [row] = await t.admin<{ at: Date }[]>`
    select m.created_at as at from public.messages m
    where m.tenant_id = ${A.tenantId} and m.role = 'user' order by m.created_at desc limit 1`
  clock.set(new Date((row?.at ?? new Date()).getTime() + seconds * 1000))
}

const replies = () => provider.texts().filter((x) => x.startsWith('Respuesta a:'))

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Garantía de respuesta')
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.ai_failure_incidents where tenant_id = ${A.tenantId}`
})

describe('vigilante de respuestas ', () => {
  it('turno perdido → lo reintenta una vez y responde, con la traza de reintento', async () => {
    await receiveAndLoseTurn('¿tienen apartamentos en Chía?')
    // Dentro del tope de la ventana + 60 s todavía no es un turno perdido.
    await clockAt(60)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 0 })
    expect(ai.runs).toHaveLength(0)

    await clockAt(45 + 61)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 1, alerted: 0 })
    expect(ai.runs.map((r) => r.inbound.text)).toEqual(['¿tienen apartamentos en Chía?'])
    expect(replies()).toHaveLength(1)
    const traces = await t.admin<{ reason: string | null; outcome: string }[]>`
      select reason, outcome from public.assistant_turn_traces where conversation_id = ${await conversationId()}`
    expect(traces).toEqual([{ reason: RETRY_NOTE, outcome: 'replied' }])

    // Ya respondido: la pasada siguiente no hace nada (nunca doble respuesta).
    await clockAt(200)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 0 })
    expect(replies()).toHaveLength(1)
  })

  it('si el reintento también se pierde → aviso de «Fallas de la IA» y chat escalado', async () => {
    await receiveAndLoseTurn('quiero agendar una visita')
    const conv = await conversationId()
    const [m] = await t.admin<{ id: string }[]>`
      select id from public.messages where conversation_id = ${conv} and role = 'user'`
    if (!m) throw new Error('sin mensaje del cliente')
    // La pasada anterior ya lo reintentó y ese turno tampoco terminó.
    await t.admin`update public.conversations
      set context = context || jsonb_build_object('reply_watchdog',
        jsonb_build_object('message_id', ${m.id}::text, 'stage', 'retried'))
      where id = ${conv}`
    await clockAt(45 + 61)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 1 })
    expect(ai.runs).toHaveLength(0)
    const esc = await t.admin<{ reason: string; priority: string; status: string }[]>`
      select reason, priority, status from public.escalations where conversation_id = ${conv}`
    expect(esc).toEqual([{ reason: 'other', priority: 'high', status: 'open' }])
    const incidents = await t.admin<{ kind: string; total: number }[]>`
      select kind, total from public.ai_failure_incidents where tenant_id = ${A.tenantId}`
    expect(incidents).toEqual([{ kind: 'unavailable', total: 1 }])
    // Queda procesado aunque el turno nunca hubiera creado su contexto.
    const [ctx] = await t.admin<{ processed: boolean }[]>`
      select cc.last_processed_at >= m.created_at as processed
      from public.conversation_context cc join public.messages m on m.id = ${m.id}
      where cc.conversation_id = ${conv}`
    expect(ctx?.processed).toBe(true)
    // Avisa una sola vez: queda procesado (el botón «Responder con IA» lo retoma).
    await clockAt(300)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 0 })
  })

  it('con el Empleado IA en pausa (lo atiende una persona) no hace nada', async () => {
    await receiveAndLoseTurn('hola, sigo esperando')
    await t.admin`update public.conversations set bot_paused = true, bot_paused_reason = 'manual'
      where tenant_id = ${A.tenantId}`
    await clockAt(45 + 61)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 0 })
    expect(ai.runs).toHaveLength(0)
    expect(provider.texts()).toEqual([])
  })

  it('lo que la IA decidió no contestar (ya procesado) no se reintenta', async () => {
    await receiveAndLoseTurn('ok gracias')
    // Como lo deja `sin_respuesta`: el mensaje marcado procesado en el contexto de la conversación.
    await t.admin`insert into public.conversation_context (conversation_id, tenant_id, last_processed_at)
      select c.id, c.tenant_id,
        (select max(m.created_at) from public.messages m where m.conversation_id = c.id)
      from public.conversations c where c.tenant_id = ${A.tenantId}
      on conflict (conversation_id) do update set last_processed_at = excluded.last_processed_at`
    await clockAt(45 + 61)
    expect(await watchUnansweredTurns(t.deps)).toEqual({ retried: 0, alerted: 0 })
    expect(ai.runs).toHaveLength(0)
  })
})
