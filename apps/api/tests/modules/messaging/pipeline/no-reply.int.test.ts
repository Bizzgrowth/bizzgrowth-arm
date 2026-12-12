import type { AssistantState, Message, ReleaseConversationResult } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunRequest, AgentRunResult } from '../../../../src/integrations/ai/client'
import { JOB_NAMES } from '../../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../../src/integrations/testing'
import type { InboundMessage } from '../../../../src/integrations/whatsapp'
import { dispatchOutbox } from '../../../../src/jobs/outbox'
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { type Client, cleanupTestData, registerTenant } from '../../../support/int-app'
import { addMessage, seedConversation } from '../../inbox/inbox.test-helper'

/*
 * El Empleado IA decide «no hace falta responder» (`skipped_reason: 'no_reply'`): nada al
 * cliente, sin pausa, sin escalación, «escribiendo…» apagado y traza «Decidió no responder» con
 * el motivo; el siguiente mensaje se atiende normal. Tope de «sin respuesta» seguidos (nodo
 * Reglas y límites, por defecto 3): el siguiente deja nota interna y avisa al equipo, SIN pausa
 * ni escalación. Un vacío SIN la marca sigue siendo falla, como antes.
 */

const CLIENT = '+573005550150'
/** WhatsApp del administrador (sin asesor asignado, el aviso interno va al equipo). */
const STAFF = '+573009990150'
const MOTIVE = 'Agradeció y se despidió; no hay nada pendiente'
const NO_REPLY: Partial<AgentRunResult> = {
  reply_text: '',
  skipped_reason: 'no_reply',
  no_reply_reason: MOTIVE,
  tool_trace: [{ name: 'sin_respuesta', args: { motivo: MOTIVE }, success: true, duration_ms: 1 }],
}

const provider = fakeProvider('evolution')
let aiReply: ((req: AgentRunRequest) => Partial<AgentRunResult> | Error) | null = null
const ai = fakeAi((req) => aiReply?.(req) ?? {})
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string; client: Client }
let seq = 0

function msg(text: string): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from: CLIENT,
    replyTo: CLIENT.slice(1),
    messageId: `T150-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente',
    timestamp: new Date(),
  }
}

/** Mensaje del cliente → trabajo de entrada → turno (con el reloj pasada la ventana). */
async function turn(text: string) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
}

const presence = () => provider.sent.filter((s) => s.kind === 'presence')

async function conversation() {
  const [row] = await t.admin<
    { id: string; bot_paused: boolean; status: string; context: Record<string, unknown> }[]
  >`
    select c.id, c.bot_paused, c.status, c.context from public.conversations c
    join public.leads l on l.id = c.lead_id
    where l.tenant_id = ${A.tenantId} and l.phone = ${CLIENT}`
  if (!row) throw new Error('sin conversación')
  return row
}

const escalations = () =>
  t.admin<{ priority: string; reason: string; reason_detail: string }[]>`
    select priority, reason, reason_detail from public.escalations where tenant_id = ${A.tenantId}`

const systemNotes = (convId: string) =>
  t.admin<{ content: string }[]>`
    select content from public.messages where conversation_id = ${convId} and role = 'system'`

const noReplySteps = () =>
  t.admin<{ status: string; details: Record<string, unknown> }[]>`
    select status, details from public.monitor_process_logs
    where tenant_id = ${A.tenantId} and step = 'no_reply' order by logged_at`

async function lastUserTrace() {
  const conv = await conversation()
  const res = await A.client.get<{ items: Message[] }>(`/v1/conversations/${conv.id}/messages`)
  return res.body.data.items.filter((m) => m.role === 'user').at(-1)?.assistantTrace
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app, 'Sin respuesta del Empleado IA')
  A = {
    tenantId: a.tenantId,
    client: a.client,
    channelId: await connectDefaultChannel(t, a.tenantId),
  }
  await t.admin`update public.users set phone = ${STAFF} where tenant_id = ${A.tenantId}`
})

/** Textos enviados al cliente y al equipo (por número). */
const textsTo = (phone: string) =>
  provider.sent.filter((s) => s.kind === 'text' && s.to.replace(/\D/g, '') === phone.slice(1))

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  ai.runs.splice(0)
  aiReply = null
  t.queue.clear()
  await t.admin`delete from public.escalations where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.leads where tenant_id = ${A.tenantId}`
  await t.admin`delete from public.monitor_process_logs where tenant_id = ${A.tenantId}`
})

describe('«sin respuesta» decidido por el Empleado IA', () => {
  it('no envía, no pausa, no escala, apaga «escribiendo…» y deja la traza con el motivo', async () => {
    aiReply = () => NO_REPLY
    await turn('ok gracias 👍')
    await waitFor(() => presence().some((p) => p.state === 'paused'))

    expect(ai.runs).toHaveLength(1)
    expect(ai.runs[0]?.assistant_config?.tools).toContain('sin_respuesta')
    expect(provider.texts()).toEqual([])
    expect(presence().map((p) => p.state)).toContain('composing')
    expect(presence().at(-1)?.state).toBe('paused')
    const conv = await conversation()
    expect(conv).toMatchObject({ bot_paused: false, status: 'active' })
    expect(conv.context.no_reply).toEqual({ streak: 1 })
    expect(await escalations()).toEqual([])
    expect(await systemNotes(conv.id)).toEqual([])
    // Ni el texto de contingencia ni un mensaje del Empleado IA en el historial.
    const [{ n } = { n: -1 }] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.messages
      where conversation_id = ${conv.id} and role = 'assistant'`
    expect(n).toBe(0)

    const trace = await lastUserTrace()
    expect(trace).toMatchObject({ outcome: 'no_reply', trigger: 'message', steps: [] })
    expect(trace?.reason).toContain(MOTIVE)
    expect(trace?.reason).toContain('El chat sigue activo')
    expect(await noReplySteps()).toEqual([
      {
        status: 'skipped',
        details: { reason: MOTIVE, streak: 1, limit: 3 },
      },
    ])
  })

  it('la próxima vez que el cliente escribe, atiende normal y la cuenta vuelve a cero', async () => {
    aiReply = () => NO_REPLY
    await turn('listo, mil gracias')
    aiReply = null
    await turn('¿y tienen algo en Laureles?')
    expect(ai.runs).toHaveLength(2)
    // Lo ya atendido no vuelve como pendiente.
    expect(ai.runs[1]?.inbound.text).toBe('¿y tienen algo en Laureles?')
    expect(provider.texts()).toEqual(['Respuesta a: ¿y tienen algo en Laureles?'])
    expect((await conversation()).context.no_reply).toEqual({ streak: 0 })
  })

  it('tope: tras 3 «sin respuesta» seguidos, el 4.º deja nota interna y avisa al equipo, sin pausa ni escalación', async () => {
    aiReply = () => NO_REPLY
    for (const text of ['gracias', '👍', 'ok', 'listo']) await turn(text)
    expect(ai.runs).toHaveLength(4)
    // Al cliente, nada; al equipo, UN aviso interno (al 4.º, no antes).
    expect(textsTo(CLIENT)).toEqual([])
    const notices = textsTo(STAFF)
    expect(notices).toHaveLength(1)
    expect(notices[0]?.text).toContain('decidió no responder 4 veces seguidas')
    expect(notices[0]?.text).toContain('revisa el chat')
    const steps = await noReplySteps()
    expect(steps.map((s) => [s.status, s.details.streak])).toEqual([
      ['skipped', 1],
      ['skipped', 2],
      ['skipped', 3],
      ['error', 4],
    ])
    expect(steps.at(-1)?.details).toMatchObject({ team_notified: true })
    const conv = await conversation()
    expect(conv).toMatchObject({ bot_paused: false, status: 'active' })
    expect(await escalations()).toEqual([])
    const notes = await systemNotes(conv.id)
    expect(notes).toHaveLength(1)
    expect(notes[0]?.content).toContain('Nota interna (no se envió al cliente)')
    expect(notes[0]?.content).toContain(
      'El Empleado IA decidió no responder 4 veces seguidas; revisa el chat',
    )
    expect(conv.context.no_reply).toEqual({ streak: 0 })
    expect((await lastUserTrace())?.reason).toContain('4 veces seguidas (tope: 3)')

    // Sigue activo y la cuenta empezó de nuevo: el próximo mensaje se atiende normal.
    aiReply = null
    await turn('¿tienen apartamentos en Envigado?')
    expect(textsTo(CLIENT).map((s) => s.text)).toEqual([
      'Respuesta a: ¿tienen apartamentos en Envigado?',
    ])
  })

  it('el tope se edita en «Reglas y límites» y aplica al publicar', async () => {
    const st = (await A.client.get<AssistantState>('/v1/assistant')).body.data
    const saved = await A.client.patch<AssistantState>('/v1/assistant/draft/nodes/rules', {
      expectedRevision: st.draftRevision,
      values: { no_reply_max_streak: 1 },
    })
    expect(saved.status).toBe(200)
    const pub = await A.client.post<AssistantState>('/v1/assistant/publish', {
      expectedRevision: saved.body.data.draftRevision,
      note: 'Tope de sin respuesta en 1',
    })
    expect(pub.status).toBe(200)
    try {
      aiReply = () => NO_REPLY
      await turn('gracias!')
      await turn('😊')
      expect((await noReplySteps()).map((s) => s.status)).toEqual(['skipped', 'error'])
      expect(await systemNotes((await conversation()).id)).toHaveLength(1)
      expect(textsTo(STAFF)).toHaveLength(1)
      expect(await escalations()).toEqual([])
      // El tope es de la API: la IA no lo recibe.
      expect(ai.runs[0]?.assistant_config?.nodes.rules).not.toHaveProperty('no_reply_max_streak')
    } finally {
      const now = (await A.client.get<AssistantState>('/v1/assistant')).body.data
      const back = await A.client.patch<AssistantState>('/v1/assistant/draft/nodes/rules', {
        expectedRevision: now.draftRevision,
        values: { no_reply_max_streak: 3 },
      })
      await A.client.post('/v1/assistant/publish', {
        expectedRevision: back.body.data.draftRevision,
        note: 'Tope por defecto',
      })
    }
  })

  it('un vacío SIN la marca sigue siendo falla: contingencia y escalación, como antes', async () => {
    aiReply = () => ({ reply_text: '', skipped_reason: null })
    await turn('hola, ¿me ayudas?')
    expect(provider.texts()).toHaveLength(1)
    expect(provider.texts()[0]).not.toBe('')
    const [esc] = await escalations()
    expect(esc).toMatchObject({ priority: 'high', reason_detail: 'El Empleado IA respondió vacío' })
    expect(await noReplySteps()).toEqual([])
  })
})

describe('turno al devolver el control  con «sin respuesta»', () => {
  it('la IA decide no responder: nada al cliente, sigue activo y la traza dice «al retomar»', async () => {
    const c = await seedConversation(t, A.tenantId, {
      channelId: A.channelId,
      botPaused: true,
      text: 'Hola, busco casa',
      inboundHoursAgo: 2,
    })
    await addMessage(t, A.tenantId, c.convId, 'assistant', 'Te envié las opciones', {
      minutesAgo: 30,
    })
    await addMessage(t, A.tenantId, c.convId, 'user', 'Perfecto, gracias 🙌', {
      minutesAgo: 10,
      channelId: A.channelId,
    })
    aiReply = () => NO_REPLY
    const res = await A.client.post<ReleaseConversationResult>(
      `/v1/conversations/${c.convId}/release`,
    )
    expect(res.body.data.assistantResume).toMatchObject({ action: 'reply' })
    clock.set(new Date(Date.now() + 60_000))
    await dispatchOutbox(t.deps)
    await t.queue.runAll((n) => n === JOB_NAMES.reply)

    expect(ai.runs).toHaveLength(1)
    expect(provider.texts()).toEqual([])
    const [conv] = await t.admin<{ bot_paused: boolean }[]>`
      select bot_paused from public.conversations where id = ${c.convId}`
    expect(conv?.bot_paused).toBe(false)
    expect(await escalations()).toEqual([])
    const traces = await t.admin<{ trigger: string; outcome: string; reason: string }[]>`
      select trigger, outcome, reason from public.assistant_turn_traces
      where conversation_id = ${c.convId}`
    expect(traces).toHaveLength(1)
    expect(traces[0]).toMatchObject({ trigger: 'resume', outcome: 'no_reply' })
    expect(traces[0]?.reason).toContain(MOTIVE)
  })
})
