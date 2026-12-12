import { COLD_FOLLOWUP_OPTION_IDS } from '@inmobiliaria/contracts'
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
import { sendColdFollowups } from '../../src/jobs/automations'
import { serializeInbound } from '../../src/modules/messaging/pipeline'
import { bogota, businessWeek } from '../support/agenda-time'
import {
  chatWith,
  coldHistory,
  enableAutomation,
  fakeAutomationsAi,
} from '../support/client-automations'
import { cleanupTestData, registerTenant } from '../support/int-app'

/*
 * Plantilla de Meta `seguimiento_cliente` para el seguimiento en frío: por la API
 * oficial fuera de 24 h sale la plantilla SOLO si está aprobada en esa vía; sin aprobar no sale y
 * la traza dice su estado; por QR sigue el texto de la IA; «Ya no busco» = baja.
 */

const W = businessWeek(4)
const TUE_10 = bogota(W.tue, '10:00')
const clock = testClock(TUE_10)
const provider = fakeProvider('evolution')
const auto = fakeAutomationsAi()
const ai = fakeAi()
ai.ai.automations = auto.client
let t: TestApp
let M: { tenantId: string; channelId: string; name: string }
let Q: string
let seq = 0

const toPhone = (phone: string) => provider.sent.filter((s) => s.to === phone)
const coldMark = async (conversationId: string) =>
  (
    await t.admin<{ mark: { status: string; reason: string | null } | null }[]>`
      select context -> 'cold_followup' as mark from public.conversations where id = ${conversationId}`
  )[0]?.mark ?? null

async function templateState(status: string | null) {
  const state = status ? { remote: { seguimiento_cliente: { status, reason: null } } } : null
  await t.admin`update public.whatsapp_channels set templates_state = ${
    state ? t.admin.json(state as never) : null
  } where id = ${M.channelId}`
}

async function press(phone: string, payload: string, title: string) {
  seq++
  const m: InboundMessage = {
    tenantId: M.tenantId,
    channelId: M.channelId,
    provider: 'meta',
    from: phone,
    replyTo: phone,
    messageId: `T251-${seq}-${Date.now()}`,
    type: 'button',
    text: title,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: payload,
    senderName: 'Sofía',
    timestamp: clock.now(),
  }
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  const m = await registerTenant(t.app)
  const channelId = await connectDefaultChannel(t, m.tenantId, 'meta')
  const [row] = await t.admin<{ name: string }[]>`
    select name from public.tenants where id = ${m.tenantId}`
  M = { tenantId: m.tenantId, channelId, name: row?.name ?? '' }
  Q = (await registerTenant(t.app)).tenantId
  await connectDefaultChannel(t, Q, 'evolution')
  await enableAutomation(t, M.tenantId, 'cold_followup', { days: 2 })
  await enableAutomation(t, Q, 'cold_followup', { days: 2 })
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  auto.followups.length = 0
  auto.state.followup = { send: true, text: '¡Hola Sofía! ¿Seguimos con tu búsqueda en Chapinero?' }
  clock.set(TUE_10)
  await templateState(null)
})

describe('plantilla del seguimiento en frío (API oficial)', () => {
  it('aprobada → sale la plantilla con cliente, Empleado IA e inmobiliaria; queda en la Bandeja', async () => {
    await templateState('approved')
    const c = await chatWith(t, M.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    const sent = toPhone(c.phone)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      kind: 'template',
      template: {
        name: 'seguimiento_cliente',
        params: ['Sofía', 'el asistente virtual', M.name],
        buttons: [
          { title: 'Sí, cuéntame', payload: COLD_FOLLOWUP_OPTION_IDS.yes },
          { title: 'Ya no busco', payload: COLD_FOLLOWUP_OPTION_IDS.stop },
        ],
      },
    })
    // La IA decidió que había intención (su texto no sale: Meta exige la plantilla).
    expect(auto.followups).toHaveLength(1)
    const [msg] = await t.admin<
      {
        role: string
        content: string
        delivery_status: string
        details: { automation?: string; template?: string; menu?: { options: unknown[] } }
      }[]
    >`select role, content, delivery_status, details from public.messages
      where conversation_id = ${c.conversationId} and details ->> 'automation' = 'cold_followup'`
    expect(msg).toMatchObject({ role: 'assistant', delivery_status: 'sent' })
    expect(msg?.content).toContain(`Hola Sofía, soy el asistente virtual de ${M.name}`)
    expect(msg?.details.template).toBe('seguimiento_cliente')
    expect(msg?.details.menu?.options).toHaveLength(2)
    expect(await coldMark(c.conversationId)).toMatchObject({ status: 'sent' })
    const [audit] = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${M.tenantId}
        and action = 'automation.cold_followup.sent' and entity_id = ${c.conversationId}`
    expect(audit?.diff).toMatchObject({ template: 'seguimiento_cliente', reason: null })
  })

  it('sin aprobar (en revisión, rechazada o sin crear) → no sale; la traza dice el estado', async () => {
    for (const status of ['pending', 'rejected', null]) {
      await templateState(status)
      const c = await chatWith(t, M.tenantId, TUE_10, coldHistory(3))
      await sendColdFollowups(t.deps)
      expect(toPhone(c.phone), String(status)).toHaveLength(0)
      expect(await coldMark(c.conversationId)).toMatchObject({
        status: 'skipped',
        reason: 'window_closed',
      })
      const [audit] = await t.admin<{ diff: Record<string, unknown> }[]>`
        select diff from public.audit_log where tenant_id = ${M.tenantId}
          and action = 'automation.cold_followup.skipped' and entity_id = ${c.conversationId}`
      expect(audit?.diff).toMatchObject({
        reason: 'window_closed',
        template: 'seguimiento_cliente',
        templateStatus: status ?? 'missing',
      })
      const [log] = await t.admin<{ details: Record<string, unknown> }[]>`
        select details from public.monitor_process_logs where tenant_id = ${M.tenantId}
          and lead_id = ${c.leadId} and details ->> 'automation' = 'cold_followup'`
      expect(log?.details).toMatchObject({ templateStatus: status ?? 'missing' })
    }
    // Sin plantilla no se gasta la IA ni se reintenta en la siguiente pasada.
    expect(auto.followups).toHaveLength(0)
    await templateState('approved')
    await sendColdFollowups(t.deps)
    expect(provider.sent).toHaveLength(0)
  })

  it('aprobada pero el cliente pidió la baja  → no sale: mismas compuertas', async () => {
    await templateState('approved')
    const c = await chatWith(t, M.tenantId, TUE_10, coldHistory(3))
    await t.admin`insert into public.excluded_contacts (tenant_id, phone, reason, source)
      values (${M.tenantId}, ${c.phone}, 'pidió no recibir mensajes', 'opt_out')`
    await sendColdFollowups(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    expect(await coldMark(c.conversationId)).toMatchObject({ reason: 'excluded' })
  })

  it('por QR (Evolution) sigue igual: texto libre de la IA, sin plantilla', async () => {
    const c = await chatWith(t, Q, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(c.phone)).toHaveLength(1)
    expect(toPhone(c.phone)[0]).toMatchObject({ kind: 'text' })
    expect(toPhone(c.phone)[0]?.text).toContain('Chapinero')
  })

  it('«Ya no busco» = baja de los proactivos ; «Sí, cuéntame» no da de baja', async () => {
    await templateState('approved')
    const yes = await chatWith(t, M.tenantId, TUE_10, coldHistory(3))
    const stop = await chatWith(t, M.tenantId, TUE_10, coldHistory(3))
    await sendColdFollowups(t.deps)
    expect(toPhone(yes.phone)).toHaveLength(1)
    expect(toPhone(stop.phone)).toHaveLength(1)
    clock.set(new Date(TUE_10.getTime() + 3600_000))
    await press(yes.phone, COLD_FOLLOWUP_OPTION_IDS.yes, 'Sí, cuéntame')
    await press(stop.phone, COLD_FOLLOWUP_OPTION_IDS.stop, 'Ya no busco')
    const optOut = async (phone: string) =>
      (
        await t.admin<{ n: number }[]>`select count(*)::int as n from public.excluded_contacts
          where tenant_id = ${M.tenantId} and phone = ${phone} and source = 'opt_out'`
      )[0]?.n ?? 0
    expect(await optOut(stop.phone)).toBe(1)
    expect(await optOut(yes.phone)).toBe(0)
    // La elección quedó resuelta por el menú del mensaje, no por el texto.
    const [choice] = await t.admin<{ details: { choice?: { optionId: string } } }[]>`
      select details from public.messages where conversation_id = ${yes.conversationId}
        and role = 'user' and details -> 'choice' is not null`
    expect(choice?.details.choice?.optionId).toBe(COLD_FOLLOWUP_OPTION_IDS.yes)
    const [audit] = await t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${M.tenantId}
        and action = 'lead.no_contact' and entity_id = ${stop.leadId}`
    expect(audit?.diff).toMatchObject({ source: 'opt_out', by: 'cold_followup_button' })
  })
})
