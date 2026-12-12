import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AgentRunResult } from '../../../../src/integrations/ai/client'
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
import { serializeInbound } from '../../../../src/modules/messaging/pipeline'
import { PROMISED_DETAIL } from '../../../../src/modules/messaging/pipeline/promised-escalation'
import { cleanupTestData, registerTenant } from '../../../support/int-app'

/*
 * (campaña P5) — La respuesta dice «ya escalé» y el turno no creó la escalación: la API
 * la crea (red de seguridad) con el motivo según lo que pidió el cliente; si la IA ya escaló o
 * solo ofrece un asesor, no se toca nada. El cliente recibe la respuesta igual.
 */

const provider = fakeProvider('evolution')
let reply: Partial<AgentRunResult> = {}
const ai = fakeAi(() => reply)
const clock = testClock()
let t: TestApp
let A: { tenantId: string; channelId: string }
let seq = 0

async function turn(from: string, text: string) {
  seq++
  const msg: InboundMessage = {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `T216-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Cliente',
    timestamp: new Date(),
  }
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.advance(60_000)
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const escalationsOf = (phone: string) =>
  t.admin<{ reason: string; reason_detail: string | null; priority: string }[]>`
    select e.reason, e.reason_detail, e.priority from public.escalations e
    join public.leads l on l.id = e.lead_id
    where e.tenant_id = ${A.tenantId} and l.phone like ${`%${phone}`}`

const pausedOf = async (phone: string) => {
  const [c] = await t.admin<{ bot_paused: boolean }[]>`
    select c.bot_paused from public.conversations c join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${A.tenantId} and l.phone like ${`%${phone}`}`
  return c?.bot_paused ?? null
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const a = await registerTenant(t.app)
  A = { tenantId: a.tenantId, channelId: await connectDefaultChannel(t, a.tenantId) }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  t.queue.clear()
})

describe('red de seguridad de la escalación prometida', () => {
  it('pide una persona y la IA dice «ya escalé» sin escalar → traspaso creado y chat en pausa', async () => {
    reply = { reply_text: 'Ya escalé tu solicitud para que un asesor se comunique contigo.' }
    await turn('+573005550001', 'quiero hablar con una persona real, no con un bot')
    // El cliente recibe la respuesta igual (la red no la cambia ni la frena).
    expect(provider.texts()).toContain(
      'Ya escalé tu solicitud para que un asesor se comunique contigo.',
    )
    const rows = await escalationsOf('573005550001')
    expect(rows).toEqual([
      { reason: 'user_request', reason_detail: PROMISED_DETAIL, priority: 'high' },
    ])
    expect(await pausedOf('573005550001')).toBe(true)
  })

  it('un dato que confirma el equipo → escalación informativa: la IA sigue atendiendo', async () => {
    reply = { reply_text: 'Listo, ya le avisé al asesor para que te confirme la administración.' }
    await turn('+573005550002', 'cuanto es la administracion del 305?')
    const rows = await escalationsOf('573005550002')
    expect(rows).toEqual([
      { reason: 'complex_question', reason_detail: PROMISED_DETAIL, priority: 'normal' },
    ])
    expect(await pausedOf('573005550002')).toBe(false)
  })

  it('si la IA ya escaló o solo OFRECE un asesor, no se crea nada', async () => {
    reply = { reply_text: 'Ya escalé tu caso.', actions_performed: ['escalation_created'] }
    await turn('+573005550003', 'quiero un asesor')
    reply = { reply_text: 'Si quieres, un asesor te acompaña con el banco 😊' }
    await turn('+573005550004', 'aplica crédito?')
    expect(await escalationsOf('573005550003')).toEqual([])
    expect(await escalationsOf('573005550004')).toEqual([])
  })
})
