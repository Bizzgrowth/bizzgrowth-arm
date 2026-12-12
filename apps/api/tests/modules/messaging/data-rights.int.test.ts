import { bogotaDate, dataRequestDueOn, revocationConfirmationText } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeAi,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { contactHash, contactHashKeys } from '../../../src/modules/data-rights/contact-hash'
import { notify } from '../../../src/modules/messaging/notifier'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * revocatoria y solicitud de supresión POR CHAT, antes de la IA. "Borren mis datos" →
 * evidencia `revocation`, contacto excluido (con huella), escalación `data_rights` (bot en pausa),
 * solicitud de titular (reclamo, 15 días hábiles) y confirmación legal al titular, sin llamar a la
 * IA. Lo que escriba después se guarda para el equipo, sin IA ni respuesta. Los avisos
 * automáticos (p. ej. recordatorios de citas) ya no le llegan.
 */

const CLIENT = '+573006660011'
const provider = fakeProvider('evolution')
const ai = fakeAi((req) => ({ reply_text: `Respuesta a: ${req.inbound.text}` }))
const clock = testClock()

let t: TestApp
let A: { tenantId: string; channelId: string; name: string }
let seq = 0

function msg(text: string, from = CLIENT): InboundMessage {
  seq++
  return {
    tenantId: A.tenantId,
    channelId: A.channelId,
    provider: 'evolution',
    from,
    replyTo: from.slice(1),
    messageId: `T46-${seq}-${Date.now()}`,
    type: 'text',
    text,
    mediaRef: null,
    fromMe: false,
    isGroup: false,
    buttonPayload: null,
    senderName: 'Titular Chat',
    timestamp: new Date(),
  }
}

async function converse(text: string, from = CLIENT) {
  await t.deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(msg(text, from)) })
  await t.queue.runAll((n) => n === JOB_NAMES.inbound)
  clock.set(new Date(Date.now() + 60_000))
  await t.queue.runAll((n) => n === JOB_NAMES.reply)
}

const leadOf = async (phone: string) => {
  const [l] = await t.admin<{ id: string }[]>`
    select id from public.leads where tenant_id = ${A.tenantId} and phone = ${phone}`
  return l?.id ?? ''
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock, constants: { BOT_PRIVACY_NOTICE: false } })
  const a = await registerTenant(t.app)
  const [row] = await t.admin<{ name: string }[]>`
    select name from public.tenants where id = ${a.tenantId}`
  A = {
    tenantId: a.tenantId,
    channelId: await connectDefaultChannel(t, a.tenantId),
    name: row?.name ?? '',
  }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  ai.runs.splice(0)
  t.queue.clear()
})

describe('revocatoria por chat ', () => {
  it('una conversación normal no se ve afectada ("no autorizo la visita del martes")', async () => {
    await converse('Hola, busco apartamento')
    await converse('No autorizo la visita del martes, mejor el jueves')
    expect(ai.runs).toHaveLength(2)
    expect(provider.texts()).toEqual([
      'Respuesta a: Hola, busco apartamento',
      'Respuesta a: No autorizo la visita del martes, mejor el jueves',
    ])
  })

  it('"Bórrenme mis datos": se tramita antes de la IA y se confirma al titular', async () => {
    await converse('Por favor bórrenme mis datos de su base')
    expect(ai.runs).toHaveLength(0)
    expect(provider.texts()).toEqual([revocationConfirmationText(A.name)])
    const leadId = await leadOf(CLIENT)
    const tenantId = A.tenantId

    const [consent] = await t.admin<Record<string, unknown>[]>`
      select purpose, channel, consent_version from public.consent_records
      where subject_type = 'lead' and subject_id = ${leadId} order by created_at desc limit 1`
    expect(consent).toEqual({
      purpose: 'revocation',
      channel: 'whatsapp',
      consent_version: 'revocatoria/1',
    })
    const hash = contactHash(contactHashKeys(t.deps.env)[0] as Buffer, tenantId, {
      channel: 'whatsapp',
      id: CLIENT,
    })
    const ex = await t.admin<Record<string, unknown>[]>`
      select phone, source, contact_hash from public.excluded_contacts
      where tenant_id = ${tenantId}`
    expect(ex).toEqual([{ phone: CLIENT, source: 'revocation', contact_hash: hash }])

    const [esc] = await t.admin<Record<string, unknown>[]>`
      select e.id, e.reason, e.priority, e.status, c.bot_paused
      from public.escalations e join public.conversations c on c.id = e.conversation_id
      where e.lead_id = ${leadId}`
    expect(esc).toMatchObject({
      reason: 'data_rights',
      priority: 'high',
      status: 'open',
      bot_paused: true,
    })
    const today = bogotaDate(new Date())
    const [req] = await t.admin<Record<string, unknown>[]>`
      select kind, topic, channel, origin, status, received_on::text as received_on,
             due_on::text as due_on, escalation_id
      from public.data_subject_requests where lead_id = ${leadId}`
    expect(req).toEqual({
      kind: 'claim',
      topic: 'suppression',
      channel: 'whatsapp',
      origin: 'chat',
      status: 'open',
      received_on: today,
      due_on: dataRequestDueOn('claim', today),
      escalation_id: esc?.id,
    })
    const [ev] = await t.admin`
      select 1 from public.outbox_events
      where tenant_id = ${tenantId} and type = 'escalation.created'
        and payload->>'escalationId' = ${String(esc?.id)}`
    expect(ev).toBeDefined()
  })

  it('lo que escribe después se guarda para el equipo, sin IA ni respuesta', async () => {
    await converse('¿Ya borraron mis datos?')
    expect(ai.runs).toHaveLength(0)
    expect(provider.texts()).toEqual([])
    const leadId = await leadOf(CLIENT)
    const [last] = await t.admin<{ role: string; content: string }[]>`
      select m.role, m.content from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where c.lead_id = ${leadId} order by m.created_at desc limit 1`
    expect(last).toEqual({ role: 'user', content: '¿Ya borraron mis datos?' })
    // Repetir la solicitud no duplica la solicitud ni la escalación.
    const [counts] = await t.admin<{ r: number; e: number }[]>`
      select (select count(*)::int from public.data_subject_requests where lead_id = ${leadId}) as r,
             (select count(*)::int from public.escalations where lead_id = ${leadId}) as e`
    expect(counts).toEqual({ r: 1, e: 1 })
  })

  it('los avisos automáticos al cliente ya no salen (recordatorios, etc.)', async () => {
    const res = await notify(t.deps, {
      tenantId: A.tenantId,
      recipient: { phone: CLIENT, name: 'Titular', type: 'client' },
      text: 'Recordatorio: mañana tienes visita',
    })
    expect(res.whatsapp).toBe(false)
    expect(provider.texts()).toEqual([])
    // A un asesor sí (aunque sea el mismo número, el destinatario no es el titular).
    const staff = await notify(t.deps, {
      tenantId: A.tenantId,
      recipient: { phone: '+573006669999', name: 'Asesor', type: 'agent' },
      text: 'Tienes una escalación',
    })
    expect(staff.whatsapp).toBe(true)
  })

  it('"No me escriban más" (revocatoria) desde otro número', async () => {
    const other = '+573006660022'
    await converse('Hola', other)
    provider.clear()
    ai.runs.splice(0)
    await converse('No me escriban más, gracias', other)
    expect(ai.runs).toHaveLength(0)
    expect(provider.texts()).toEqual([revocationConfirmationText(A.name)])
    const [req] = await t.admin<{ topic: string }[]>`
      select r.topic from public.data_subject_requests r join public.leads l on l.id = r.lead_id
      where l.phone = ${other}`
    expect(req?.topic).toBe('revocation')
  })
})
