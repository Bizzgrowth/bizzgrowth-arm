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
import { retryPendingMessages, sendColdFollowups } from '../../../src/jobs/automations'
import { contactHashKeys } from '../../../src/modules/data-rights/contact-hash'
import { noticeAppointmentConfirmed } from '../../../src/modules/messaging/appointments'
import { sendDeferredClientNotice } from '../../../src/modules/messaging/appointments/deferred-notice'
import { markNoContact } from '../../../src/modules/messaging/no-contact'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../../support/agenda-time'
import {
  chatWith,
  coldHistory,
  enableAutomation,
  fakeAutomationsAi,
} from '../../support/client-automations'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * Ley 2300 en TODO mensaje proactivo al cliente (RECORDATORIOS-MATRIZ.md §8): fuera de la
 * franja no sale y se REPROGRAMA; con la baja («no contactar») no sale nunca. Aquí lo que no
 * cubrían las pruebas de cada automatización (recordatorios: reminders.int; seguimiento:
 * cold-followup.int; encuesta: visit-survey-confirm.int): avisos de cambios de la cita, reintentos
 * de los mensajes de automatizaciones, la baja por número oculto y la que marca la IA.
 * Números y nombres ficticios.
 */

const SERVICE_KEY = 's'.repeat(40)
const DAY = 86_400_000
const W = businessWeek(4)
const SUNDAY_10 = new Date(bogota(W.mon, '10:00').getTime() - DAY)
const MON_07 = bogota(W.mon, '07:00')
const TUE_10 = bogota(W.tue, '10:00')
const clock = testClock(TUE_10)
const provider = fakeProvider('evolution')
const auto = fakeAutomationsAi()
const ai = fakeAi()
ai.ai.automations = auto.client
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let channelId = ''

const toPhone = (phone: string) => provider.sent.filter((s) => s.to === phone)
const keys = () => contactHashKeys(t.deps.env)

async function appointmentFor(leadId: string, at: Date, status = 'confirmed') {
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status)
    values (${A.tenantId}, ${leadId}, ${at.toISOString()}, ${status}) returning id`
  return a?.id ?? ''
}

const deferredJobs = () => t.queue.pending.filter((j) => j.name === JOB_NAMES.clientNoticeDeferred)

async function optOut(lead: { phone: string | null; lid?: string | null }) {
  await t.deps.data.withSystem((tx) =>
    markNoContact(
      tx,
      {
        tenantId: A.tenantId,
        lead: {
          phone: lead.phone,
          whatsappLid: lead.lid ?? null,
          channel: 'whatsapp',
          channelUserId: null,
        },
        name: null,
        keys: keys(),
      },
      'prueba',
    ),
  )
}

beforeAll(async () => {
  t = await buildTestApp({ provider, ai, clock })
  A = await registerTenant(t.app)
  channelId = await connectDefaultChannel(t, A.tenantId, 'evolution')
  await enableAutomation(t, A.tenantId, 'cold_followup', { days: 2 })
  await t.admin`insert into public.tenant_automations (tenant_id, type, enabled, config)
    values (${A.tenantId}, 'retry_queue', true, ${t.admin.json({ max_retries: 5 })})
    on conflict (tenant_id, type) do update set enabled = true`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(() => {
  provider.clear()
  t.queue.clear()
  clock.set(TUE_10)
})

describe('avisos de cambios en la cita (hechos por el equipo)', () => {
  it('fuera de franja: no sale; queda programado para las 7:00 del lunes y entonces sale', async () => {
    const c = await chatWith(t, A.tenantId, SUNDAY_10, coldHistory(1))
    const appt = await appointmentFor(c.leadId, TUE_10)
    clock.set(SUNDAY_10)
    await noticeAppointmentConfirmed(t.deps, A.tenantId, appt, 'agent')
    expect(toPhone(c.phone)).toHaveLength(0)
    const [job] = deferredJobs()
    expect(job?.opts.startAfterSeconds).toBe((MON_07.getTime() - SUNDAY_10.getTime()) / 1000)
    clock.set(MON_07)
    expect(await sendDeferredClientNotice(t.deps, job?.data ?? {})).toBe('sent')
    expect(toPhone(c.phone)).toHaveLength(1)
  })

  it('si la cita cambió antes de la hora permitida, el aviso viejo no sale', async () => {
    const c = await chatWith(t, A.tenantId, SUNDAY_10, coldHistory(1))
    const appt = await appointmentFor(c.leadId, TUE_10)
    clock.set(SUNDAY_10)
    await noticeAppointmentConfirmed(t.deps, A.tenantId, appt, 'agent')
    await t.admin`update public.appointments set status = 'cancelled' where id = ${appt}`
    clock.set(MON_07)
    const [job] = deferredJobs()
    expect(await sendDeferredClientNotice(t.deps, job?.data ?? {})).toBe('stale')
    expect(toPhone(c.phone)).toHaveLength(0)
  })

  it('con la baja no sale, ni en franja ni el programado (la pidió mientras tanto)', async () => {
    const c = await chatWith(t, A.tenantId, TUE_10, coldHistory(1))
    await optOut({ phone: c.phone })
    const appt = await appointmentFor(c.leadId, bogota(W.thu, '10:00'))
    await noticeAppointmentConfirmed(t.deps, A.tenantId, appt, 'agent')
    expect(toPhone(c.phone)).toHaveLength(0)

    const d = await chatWith(t, A.tenantId, SUNDAY_10, coldHistory(1))
    const appt2 = await appointmentFor(d.leadId, TUE_10)
    clock.set(SUNDAY_10)
    await noticeAppointmentConfirmed(t.deps, A.tenantId, appt2, 'agent')
    await optOut({ phone: d.phone })
    clock.set(MON_07)
    const [job] = deferredJobs()
    expect(await sendDeferredClientNotice(t.deps, job?.data ?? {})).toBe('not_sent')
    expect(toPhone(d.phone)).toHaveLength(0)
  })
})

describe('reintentos de mensajes de automatizaciones (seguimiento/encuesta)', () => {
  async function pendingAutomation(c: { leadId: string; conversationId: string; phone: string }) {
    const [m] = await t.admin<{ id: string }[]>`
      insert into public.messages (tenant_id, conversation_id, role, content, delivery_status, details)
      values (${A.tenantId}, ${c.conversationId}, 'assistant', '¿Seguimos con tu búsqueda?',
        'pending', ${t.admin.json({ automation: 'cold_followup' })}) returning id`
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.pending_messages (tenant_id, lead_id, channel_id, phone, phone_raw,
        instance, role, content, whatsapp_message_id, failure_type, max_retries, status, next_retry_at)
      values (${A.tenantId}, ${c.leadId}, ${channelId}, ${c.phone}, ${c.phone}, 'x', 'assistant',
        '¿Seguimos con tu búsqueda?', ${`db:${m?.id}`}, 'send_whatsapp', 5, 'pending',
        ${new Date(clock.now().getTime() - 60_000).toISOString()}) returning id`
    return p?.id ?? ''
  }
  const row = async (id: string) =>
    (
      await t.admin<{ status: string; retry_count: number; next_retry_at: Date }[]>`
        select status, retry_count, next_retry_at from public.pending_messages where id = ${id}`
    )[0]

  it('fuera de franja: se reprograma a la hora permitida sin gastar intento; luego sale', async () => {
    clock.set(SUNDAY_10)
    const c = await chatWith(t, A.tenantId, SUNDAY_10, coldHistory(3))
    const id = await pendingAutomation(c)
    await retryPendingMessages(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    expect(await row(id)).toMatchObject({
      status: 'pending',
      retry_count: 0,
      next_retry_at: MON_07,
    })
    clock.set(MON_07)
    await retryPendingMessages(t.deps)
    expect(toPhone(c.phone)).toHaveLength(1)
    expect((await row(id))?.status).toBe('resolved')
  })

  it('con la baja: no sale nunca (queda muerto)', async () => {
    const c = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    const id = await pendingAutomation(c)
    await optOut({ phone: c.phone })
    await retryPendingMessages(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    expect((await row(id))?.status).toBe('dead')
  })
})

describe('la baja («no contactar»)', () => {
  it('por el número oculto (LID) también frena el seguimiento aunque el lead tenga teléfono', async () => {
    const c = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    const lid = `98${c.phone.slice(-8)}`
    await t.admin`update public.leads set whatsapp_lid = ${lid} where id = ${c.leadId}`
    await optOut({ phone: null, lid })
    await sendColdFollowups(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
  })

  it('la marca la IA con `update-lead` (no_contact): queda opt_out, auditada, y no le sale nada proactivo', async () => {
    const c = await chatWith(t, A.tenantId, TUE_10, coldHistory(3))
    const turn = mintTurnToken(
      t.deps.env.APP_ENCRYPTION_KEY,
      {
        tenantId: A.tenantId,
        leadId: c.leadId,
        conversationId: c.conversationId,
        phone: c.phone,
        mode: 'live',
        deadline: null,
      },
      clock.now(),
    )
    const res = await t.app.request('/internal/bot/update-lead', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SERVICE_KEY}`,
        'X-Tenant-Id': A.tenantId,
        'X-Bot-Turn': turn,
      },
      body: JSON.stringify({ tenant_id: A.tenantId, lead_id: c.leadId, no_contact: true }),
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { no_contact?: boolean } }).data.no_contact).toBe(true)
    const [ex] = await t.admin<{ source: string }[]>`
      select source from public.excluded_contacts where tenant_id = ${A.tenantId} and phone = ${c.phone}`
    expect(ex?.source).toBe('opt_out')
    const [audit] = await t.admin<{ n: number }[]>`select count(*)::int as n from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'lead.no_contact' and entity_id = ${c.leadId}`
    expect(audit?.n).toBe(1)
    await sendColdFollowups(t.deps)
    expect(toPhone(c.phone)).toHaveLength(0)
    // Una exclusión más fuerte no baja de nivel.
    await t.admin`update public.excluded_contacts set source = 'revocation'
      where tenant_id = ${A.tenantId} and phone = ${c.phone}`
    await optOut({ phone: c.phone })
    const [after] = await t.admin<{ source: string }[]>`
      select source from public.excluded_contacts where tenant_id = ${A.tenantId} and phone = ${c.phone}`
    expect(after?.source).toBe('revocation')
  })
})
