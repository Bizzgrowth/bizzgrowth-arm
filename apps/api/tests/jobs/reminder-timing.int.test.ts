import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../src/integrations/testing'
import { sendReminders } from '../../src/jobs/automations'
import { mintTurnToken } from '../../src/modules/messaging/turn-token'
import { bogota, businessWeek } from '../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../support/int-app'

/*
 * recordatorios con sentido según cuándo se agendó. Caso real: cita pedida a
 * las 5:38 para el día siguiente a las 8:00 → el de 24 h caía dos horas después de hablar con el
 * Empleado IA. Ahora el primero se omite por el margen (8 h por defecto), el SÍ/NO va en el final
 * (2 h antes por defecto, o apenas abre la franja de la Ley 2300) y el Empleado IA y el panel
 * reciben ESE plan. 3 inmobiliarias: A (los dos recordatorios encendidos, 24 h y 2 h: los
 * valores ; los de solo el final 1 h antes, en `reminder-matrix.int.test.ts`), B (otra,
 * para el 404) y C (horas propias: 48 h, 3 h y margen de 4 h).
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('meta')
const ADVISOR = '+573009993311'
let seq = 0

let t: TestApp
let A: { tenantId: string; userId: string; client: Client }
let B: { tenantId: string; client: Client }
let C: string
let propA: string

const at = (ymd: string, hhmm: string) => bogota(ymd, hhmm).toISOString()

async function bot(path: string, body: Record<string, unknown>, leadId: string) {
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A.tenantId, leadId, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A.tenantId,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify({ tenant_id: A.tenantId, ...body }),
  })
  return {
    status: res.status,
    data: ((await res.json()) as { data: Record<string, unknown> }).data,
  }
}

/** Lead con teléfono propio (el anti-spam cuenta 2 avisos por cliente al día). */
async function lead(tenant: string) {
  seq++
  const phone = `+5730077${String(seq).padStart(5, '0')}`
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${tenant}, ${phone}, 'Camila') returning id`
  return { id: l?.id ?? '', phone }
}

async function appointment(tenant: string, leadId: string, when: Date, createdAt: Date) {
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, scheduled_at, status, created_at)
    values (${tenant}, ${leadId}, ${when.toISOString()}, 'scheduled', ${createdAt.toISOString()})
    returning id`
  return a?.id ?? ''
}

const row = async (id: string) =>
  (
    await t.admin<
      { first: boolean; final: boolean; confirmation: string; notes: string | null }[]
    >`select reminder_24h_sent as first, reminder_1h_sent as final,
        client_confirmation as confirmation, notes from public.appointments where id = ${id}`
  )[0]

const to = (phone: string) => provider.sent.filter((s) => s.to === phone)

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const a = await registerTenant(t.app)
  const b = await registerTenant(t.app)
  const c = await registerTenant(t.app)
  A = a
  B = b
  C = c.tenantId
  await connectDefaultChannel(t, A.tenantId, 'meta')
  await connectDefaultChannel(t, C, 'meta')
  await t.admin`update public.users set phone = ${ADVISOR} where tenant_id in (${A.tenantId}, ${C})`
  for (const d of [1, 2, 3, 4, 5]) {
    await t.admin`insert into public.advisor_availability (tenant_id, user_id, day_of_week, start_time, end_time)
      values (${A.tenantId}, ${A.userId}, ${d}, '08:00', '17:00')`
  }
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${A.tenantId}, 'Apto recordatorios', 'apartment', 'sale', 350000000, 'Medellín', 'Antioquia', ${['/media/x/1.jpg']})
    returning id`
  propA = p?.id ?? ''
  // A: los dos recordatorios (24 h y 2 h) en el nodo publicado.
  await a.client.get('/v1/assistant')
  const both = await a.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: { first_reminder: true, final_reminder_hours: 2 },
  })
  expect(both.status).toBe(200)
  const pubA = await a.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'prueba' })
  expect(pubA.status).toBe(200)
  // C: horas propias en el nodo publicado (editables en el panel).
  await c.client.get('/v1/assistant')
  const patch = await c.client.patch('/v1/assistant/draft/nodes/reminders', {
    expectedRevision: 0,
    values: {
      first_reminder: true,
      first_reminder_hours: 48,
      final_reminder_hours: 3,
      min_gap_hours: 4,
    },
  })
  expect(patch.status).toBe(200)
  const pub = await c.client.post('/v1/assistant/publish', { expectedRevision: 1, note: 'prueba' })
  expect(pub.status).toBe(200)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  // La base es compartida: las citas de otras inmobiliarias quedan como ya avisadas.
  await t.admin`update public.appointments set reminder_24h_sent = true, reminder_1h_sent = true
    where tenant_id not in (${A.tenantId}, ${C})`
})

describe('el Empleado IA recibe el plan real de ESA cita', () => {
  it('pedida a las 7:00 para mañana a las 10:00: sin el de 24 h; el final mañana con SÍ/NO', async () => {
    clock.set(bogota(W.mon, '07:00'))
    const l = await lead(A.tenantId)
    const r = await bot(
      'create-appointment',
      { lead_id: l.id, property_id: propA, scheduled_at: at(W.tue, '10:00') },
      l.id,
    )
    expect(r.status).toBe(201)
    expect(r.data.reminders).toEqual({
      pending_approval: false,
      first: {
        status: 'too_close',
        at: null,
        label: null,
        hours_before: 24,
        asks_confirmation: false,
      },
      final: {
        status: 'planned',
        at: `${W.tue}T08:00:00-05:00`,
        label: 'mañana a las 8:00 a. m.',
        hours_before: 2,
        asks_confirmation: true,
      },
    })
    // El panel ve el mismo plan; otra inmobiliaria, el mismo 404 que una inexistente.
    const id = r.data.appointment_id as string
    const panel = await A.client.get<Record<string, unknown>>(`/v1/appointments/${id}/reminders`)
    expect(panel.status).toBe(200)
    expect(panel.body.data).toMatchObject({
      active: true,
      first: { status: 'too_close', at: null },
      final: { status: 'planned', at: bogota(W.tue, '08:00').toISOString(), confirmation: true },
    })
    const foreign = await B.client.get(`/v1/appointments/${id}/reminders`)
    const missing = await B.client.get(`/v1/appointments/${crypto.randomUUID()}/reminders`)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(missing.body)

    // Reprogramada para el jueves: el plan se recalcula con la nueva hora.
    const moved = await bot(
      'reschedule-appointment',
      { appointment_id: id, scheduled_at: at(W.thu, '10:00') },
      l.id,
    )
    expect(moved.status).toBe(200)
    expect(moved.data.reminders).toMatchObject({
      first: {
        status: 'planned',
        label: expect.stringMatching(/^el miércoles \d+ de \S+ a las 10:00 a\. m\.$/),
        asks_confirmation: true,
      },
      final: { status: 'planned', at: `${W.thu}T08:00:00-05:00`, asks_confirmation: false },
    })
    // Fuera del camino de las pruebas del job (comparten el reloj y la inmobiliaria).
    await t.admin`update public.appointments set status = 'cancelled' where id = ${id}`
  })
})

describe('el job sigue el plan', () => {
  it('caso real: agendada a las 5:38 para mañana a las 8:00 → solo el final (7:00) con SÍ/NO', async () => {
    const l = await lead(A.tenantId)
    const id = await appointment(A.tenantId, l.id, bogota(W.wed, '08:00'), bogota(W.tue, '05:38'))
    clock.set(bogota(W.tue, '08:00'))
    expect(await sendReminders(t.deps)).toBe(0)
    // Omitido por el margen: marcado, sin la traza de la Ley 2300 (no es un fallo).
    expect(await row(id)).toMatchObject({ first: true, final: false, notes: null })
    clock.set(bogota(W.wed, '07:05'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(to(l.phone).map((s) => s.template?.name)).toEqual(['recordatorio_24h_confirmar'])
    expect(to(ADVISOR).map((s) => s.template?.name)).toEqual(['recordatorio_1h'])
    expect(await row(id)).toMatchObject({ final: true, confirmation: 'pending' })
  })

  it('agendada 3 h antes: solo el final, 2 h antes', async () => {
    const l = await lead(A.tenantId)
    const id = await appointment(A.tenantId, l.id, bogota(W.thu, '11:00'), bogota(W.thu, '08:00'))
    clock.set(bogota(W.thu, '08:55'))
    // nunca en la primera hora después de agendar (el margen del job no lo adelanta).
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.thu, '09:00'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(to(l.phone).map((s) => s.template?.name)).toEqual(['recordatorio_24h_confirmar'])
    expect(await row(id)).toMatchObject({ first: true, final: true })
  })

  it('con mucha antelación: los dos, cada uno en su hora (SÍ/NO solo en el primero)', async () => {
    const l = await lead(A.tenantId)
    const id = await appointment(A.tenantId, l.id, bogota(W.fri, '10:00'), bogota(W.mon, '07:00'))
    clock.set(bogota(W.thu, '09:45'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.thu, '09:55'))
    expect(await sendReminders(t.deps)).toBe(1)
    clock.set(bogota(W.fri, '07:55'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(to(l.phone).map((s) => s.template?.name)).toEqual([
      'recordatorio_24h_confirmar',
      'recordatorio_1h',
    ])
    expect(await row(id)).toMatchObject({ first: true, final: true, confirmation: 'pending' })
  })

  it('horas propias (C: 48 h y 3 h): cada recordatorio a su hora', async () => {
    const l = await lead(C)
    await appointment(C, l.id, bogota(W.fri, '16:00'), bogota(W.mon, '07:00'))
    clock.set(bogota(W.tue, '16:00'))
    expect(await sendReminders(t.deps)).toBe(0)
    clock.set(bogota(W.wed, '15:55'))
    expect(await sendReminders(t.deps)).toBe(1)
    clock.set(bogota(W.fri, '12:55'))
    expect(await sendReminders(t.deps)).toBe(1)
    expect(to(l.phone).map((s) => s.template?.name)).toEqual([
      'recordatorio_24h_confirmar',
      'recordatorio_1h',
    ])
  })
})
