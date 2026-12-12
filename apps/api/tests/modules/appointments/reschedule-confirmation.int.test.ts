import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { sendReminders } from '../../../src/jobs/automations'
import { outboxHandlers } from '../../../src/jobs/outbox'
import type { DomainEventMap } from '../../../src/lib/domain-events'
import { rescheduleAppointment } from '../../../src/modules/appointments/reschedule'
import { botCtx } from '../../../src/modules/messaging/store'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * ciclo de vida de una cita CONFIRMADA cuando cambia (ASISTENTE-CONFIGURABLE.md §24):
 *  - desde el chat, la confirmación era para la hora anterior → vuelve a «agendada» y el asesor
 *    sabe que debe volver a confirmarla;
 *  - con «Confirmar automáticamente» (nodo Agendamiento) nace confirmada y se re-confirma sola;
 *  - si la mueve el equipo (quien confirma), sigue confirmada;
 *  - el mismo día con poco margen, cancelar una confirmada y pasar el tope de reprogramaciones.
 * Inmobiliarias: R (valores por defecto) y AC (confirmación automática).
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('meta')
const ADVISOR_R = '+573009995501'
const ADVISOR_AC = '+573009995502'
let seq = 0

let t: TestApp
let R: { tenantId: string; userId: string; client: Client }
let AC: { tenantId: string; userId: string; client: Client }
const prop: Record<string, string> = {}

async function bot(
  tenantId: string,
  path: string,
  body: Record<string, unknown>,
  leadId: string,
  method = 'POST',
) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: tenantId, ...body }),
  })
  const json = (await res.json()) as {
    data: Record<string, unknown>
    error?: { code: string }
    escalated?: boolean
  }
  return { status: res.status, data: json.data, error: json.error, escalated: json.escalated }
}

async function lead(tenantId: string) {
  seq++
  const phone = `+5730099${String(seq).padStart(5, '0')}`
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenantId}, ${phone}, 'Andrés') returning id`
  return l?.id ?? ''
}

async function book(tenantId: string, leadId: string, when: Date) {
  const r = await bot(
    tenantId,
    'create-appointment',
    { lead_id: leadId, property_id: prop[tenantId], scheduled_at: when.toISOString() },
    leadId,
  )
  expect(r.status).toBe(201)
  return r
}

const row = async (id: string) =>
  (
    await t.admin<{ status: string; notes: string | null; kind: string | null }[]>`
      select status, notes, last_change_kind as kind from public.appointments where id = ${id}`
  )[0]

/** Corre el aviso al asesor del último `appointment.rescheduled` de la cita (outbox). */
async function rescheduleNotice(tenantId: string, id: string) {
  const [ev] = await t.admin<{ payload: DomainEventMap['appointment.rescheduled'] }[]>`
    select payload from public.outbox_events where type = 'appointment.rescheduled'
      and payload->>'appointmentId' = ${id} order by created_at desc limit 1`
  if (!ev) throw new Error('sin evento')
  await outboxHandlers['appointment.rescheduled'](t.deps, tenantId, ev.payload)
}

const texts = (phone: string) => provider.sent.filter((s) => s.to === phone).map((s) => s.text)

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  R = await registerTenant(t.app)
  AC = await registerTenant(t.app)
  for (const [tenant, phone] of [
    [R, ADVISOR_R],
    [AC, ADVISOR_AC],
  ] as const) {
    await connectDefaultChannel(t, tenant.tenantId, 'meta')
    await t.admin`update public.users set phone = ${phone} where tenant_id = ${tenant.tenantId}`
    for (const d of [1, 2, 3, 4, 5]) {
      await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
        values (${tenant.tenantId}, ${tenant.userId}, ${d}, '08:00', '17:00')`
    }
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
      values (${tenant.tenantId}, 'Casa ciclo', 'house', 'sale', 420000000, 'Medellín', 'Antioquia', ${['/media/x/1.jpg']})
      returning id`
    prop[tenant.tenantId] = p?.id ?? ''
  }
  // AC: «Confirmar automáticamente» encendido en el nodo Agendamiento (editable en el panel).
  await AC.client.get('/v1/assistant')
  const patch = await AC.client.patch('/v1/assistant/draft/nodes/scheduling', {
    expectedRevision: 0,
    values: { auto_confirm: true },
  })
  expect(patch.status).toBe(200)
  const pub = await AC.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'prueba' })
  expect(pub.status).toBe(200)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  clock.set(bogota(W.mon, '07:00'))
  await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true
    where tenant_id not in (${R.tenantId}, ${AC.tenantId})`
  await t.admin`update public.appointments set status = 'cancelled'
    where tenant_id in (${R.tenantId}, ${AC.tenantId}) and status <> 'cancelled'`
})

describe('reprogramar una cita confirmada ', () => {
  it('R1: desde el chat vuelve a «agendada», con nota, y el asesor sabe que debe reconfirmar', async () => {
    const l = await lead(R.tenantId)
    const created = await book(R.tenantId, l, bogota(W.wed, '10:00'))
    expect((created.data.appointment as { status: string }).status).toBe('scheduled')
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set status = 'confirmed' where id = ${id}`
    const moved = await bot(
      R.tenantId,
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.thu, '11:00').toISOString() },
      l,
    )
    expect(moved.status).toBe(200)
    expect(moved.data.status).toBe('scheduled')
    const r = await row(id)
    expect(r?.status).toBe('scheduled')
    expect(r?.notes).toMatch(
      /La confirmación anterior era para el .+10:00.+: hay que volver a confirmarla/,
    )
    // el contador de citas cambiadas la cuenta como «Reprogramada».
    expect(r?.kind).toBe('rescheduled')
    await rescheduleNotice(R.tenantId, id)
    expect(texts(ADVISOR_R).at(-1)).toMatch(
      /Cita reprogramada por el cliente.*Estaba confirmada para la hora anterior: vuelve a confirmarla/,
    )
  })

  it('R2: con confirmación automática nace confirmada y, al moverla, se re-confirma sola', async () => {
    const l = await lead(AC.tenantId)
    const created = await book(AC.tenantId, l, bogota(W.wed, '10:00'))
    expect((created.data.appointment as { status: string }).status).toBe('confirmed')
    const id = created.data.appointment_id as string
    const moved = await bot(
      AC.tenantId,
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.thu, '11:00').toISOString() },
      l,
    )
    expect(moved.data.status).toBe('confirmed')
    expect((await row(id))?.notes).toMatch(/Confirmada automáticamente/)
    await rescheduleNotice(AC.tenantId, id)
    expect(texts(ADVISOR_AC).at(-1)).toMatch(/Quedó confirmada automáticamente/)
  })

  it('R3: si la mueve el equipo (quien confirma), sigue confirmada', async () => {
    const l = await lead(R.tenantId)
    const created = await book(R.tenantId, l, bogota(W.wed, '10:00'))
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set status = 'confirmed' where id = ${id}`
    // La misma función que usa el panel (`POST /v1/appointments/:id/reschedule`), con el reloj de
    // la prueba (la ruta del panel usa la hora real y la semana de prueba queda fuera del horizonte).
    const res = await t.deps.data.withTenant(botCtx(R.tenantId), (tx) =>
      rescheduleAppointment(tx, {
        tenantId: R.tenantId,
        appointmentId: id,
        scheduledAt: bogota(W.thu, '14:00'),
        now: clock.now(),
        source: 'staff',
      }),
    )
    expect(res.kind).toBe('rescheduled')
    const r = await row(id)
    expect(r?.status).toBe('confirmed')
    expect(r?.notes).toMatch(/Sigue confirmada \(la movió el equipo\)/)
    await rescheduleNotice(R.tenantId, id)
    expect(texts(ADVISOR_R).at(-1)).toMatch(/Sigue confirmada\./)
  })

  it('R4: el mismo día con poco margen → los recordatorios se recalculan y no salen tarde', async () => {
    const l = await lead(R.tenantId)
    const created = await book(R.tenantId, l, bogota(W.wed, '15:00'))
    const id = created.data.appointment_id as string
    // Miércoles 8:00: la pasa a las 10:00 del mismo día → el final a las 9:00 (1 h después).
    clock.set(bogota(W.wed, '08:00'))
    const moved = await bot(
      R.tenantId,
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.wed, '10:00').toISOString() },
      l,
    )
    expect(moved.data.reminders).toMatchObject({
      final: { status: 'planned', at: `${W.wed}T09:00:00-05:00`, label: 'hoy a las 9:00 a. m.' },
    })
    clock.set(bogota(W.wed, '08:55'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.wed, '09:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    // 9:30: la vuelve a mover, a las 11:30 (2 h, la anticipación mínima) → el final a las 10:30,
    // una hora después de moverla; el de las 9:00 no se repite.
    clock.set(bogota(W.wed, '09:30'))
    const again = await bot(
      R.tenantId,
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.wed, '11:30').toISOString() },
      l,
    )
    expect(again.status).toBe(200)
    expect(again.data.reminders).toMatchObject({
      final: { status: 'planned', at: `${W.wed}T10:30:00-05:00` },
    })
    provider.clear()
    for (const [hhmm, n] of [
      ['09:35', 0],
      ['10:25', 0],
      ['10:30', 1],
      ['10:40', 0],
      ['11:05', 0],
    ] as const) {
      clock.set(bogota(W.wed, hhmm))
      expect(await sendReminders(t.deps)).toBe(n)
    }
    expect(provider.sent.filter((s) => s.to !== ADVISOR_R)).toHaveLength(1)
  })

  it('R5: cancelar una confirmada → cancelada y no sale ningún recordatorio', async () => {
    const l = await lead(R.tenantId)
    const created = await book(R.tenantId, l, bogota(W.thu, '10:00'))
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set status = 'confirmed' where id = ${id}`
    const c = await bot(
      R.tenantId,
      'cancel-appointment',
      { appointment_id: id, reason: 'Ya no puedo' },
      l,
      'PATCH',
    )
    expect(c.status).toBe(200)
    expect((await row(id))?.status).toBe('cancelled')
    clock.set(bogota(W.thu, '09:00'))
    expect(await sendReminders(t.deps)).toBe(0)
  })

  it('R6: pasado el tope de reprogramaciones → no se mueve y se escala a un asesor', async () => {
    const l = await lead(R.tenantId)
    const created = await book(R.tenantId, l, bogota(W.wed, '10:00'))
    const id = created.data.appointment_id as string
    await t.admin`update public.appointments set rescheduled_count = 2 where id = ${id}`
    const r = await bot(
      R.tenantId,
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: bogota(W.thu, '11:00').toISOString() },
      l,
    )
    expect(r.status).toBe(409)
    expect(r.error?.code).toBe('RESCHEDULE_LIMIT')
    expect(r.escalated).toBe(true)
    const [esc] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.escalations where lead_id = ${l}`
    expect(esc?.n).toBe(1)
    const [a] = await t.admin<{ at: Date }[]>`
      select scheduled_at as at from public.appointments where id = ${id}`
    expect(a?.at.toISOString()).toBe(bogota(W.wed, '10:00').toISOString())
  })
})
