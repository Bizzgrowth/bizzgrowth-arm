import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { addDaysYmd } from '../../../src/modules/appointments/slot-time'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessDayAfter, businessWeek } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * «el cambio es inmediato» (pedido del usuario): todo lo de la agenda se gestiona en el
 * panel (horario del equipo, del asesor, del inmueble o proyecto, fechas especiales y bloqueos;
 * crear, editar, desactivar y borrar), queda auditado y cambia AL INSTANTE lo que devuelve
 * `get-free-slots` (lo que consulta el asistente), sin caché vieja. Y `solicitar_cita`
 * (`create-appointment`) fuera de esas ventanas se rechaza con el motivo correcto.
 *
 * Reloj del asistente: lunes 7:00 de una semana hábil; el panel usa el reloj real (las fechas de
 * la semana elegida quedan dentro del horizonte de ambos).
 */

const SERVICE_KEY = 's'.repeat(40)
const W = businessWeek(3)
const SAT = addDaysYmd(W.mon, 5)
const clock = testClock(bogota(W.mon, '07:00'))
const provider = fakeProvider('meta')

let t: TestApp
let A: string
let admin: Client
let adminId: string
let prop: string
let lead: string

const turn = () =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId: lead, conversationId: crypto.randomUUID(), phone: '' },
    clock.now(),
  )

async function bot(path: string, body: Record<string, unknown>) {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A,
      'X-Bot-Turn': turn(),
    },
    body: JSON.stringify({ tenant_id: A, lead_id: lead, ...body }),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

/** Lo que el asistente ofrecería desde `ymd`: primer día con cupos y sus horas `HH:MM`. */
async function offered(ymd: string) {
  const r = await bot('get-free-slots', { property_id: prop, date_from: ymd, limit: 15 })
  expect(r.status).toBe(200)
  const slots = (r.body.data as { slots: { start: string }[] }).slots
  const day = slots[0]?.start.slice(0, 10) ?? null
  const hours = slots.filter((s) => s.start.slice(0, 10) === day).map((s) => s.start.slice(11, 16))
  return { day, first: hours[0] ?? null, last: hours.at(-1) ?? null }
}

const request = (ymd: string, hhmm: string) =>
  bot('create-appointment', {
    property_id: prop,
    scheduled_at: bogota(ymd, hhmm).toISOString(),
  })

async function audited(action: string) {
  const [row] = await t.admin<{ n: number }[]>`
    select count(*)::int as n from public.audit_log where tenant_id = ${A} and action = ${action}`
  return row?.n ?? 0
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const a = await registerTenant(t.app)
  A = a.tenantId
  admin = a.client
  adminId = a.userId
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${A}, 'Torre Norte 502', 'apartment', 'sale', 420000000, 'Bogotá', 'Cundinamarca', ${['/media/x/1.jpg']})
    returning id`
  prop = p?.id ?? ''
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, '+573001090001', 'Marta') returning id`
  lead = l?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('cambiar la agenda en el panel cambia AL INSTANTE lo que ofrece el asistente', () => {
  it('horario del equipo (Configuración › General)', async () => {
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '08:00', last: '17:00' })
    const res = await admin.patch('/v1/tenant', {
      settings: { working_hours: { start: '09:00', end: '12:00', days: [1, 2, 3, 4, 5] } },
    })
    expect(res.status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
    // Sábado fuera del horario del equipo: el primer día con cupos es el siguiente hábil (sin festivos).
    expect((await offered(SAT)).day).toBe(businessDayAfter(SAT))
    expect(await request(SAT, '10:00')).toMatchObject({
      status: 409,
      body: { reason: 'outside_availability' },
    })
  })

  it('horario del asesor: crear, desactivar y volver al del equipo', async () => {
    const put = (body: unknown) =>
      admin.call('PUT', `/v1/team/${adminId}/availability`, { json: body })
    const slots = [{ dayOfWeek: 3, startTime: '14:00', endTime: '16:00' }]
    expect((await put({ slots })).status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '14:00', last: '15:00' })
    expect(await request(W.wed, '10:00')).toMatchObject({
      status: 409,
      body: { reason: 'outside_availability' },
    })
    // Desactivar conserva las franjas pero vuelve a mandar el horario del equipo.
    const off = await put({ slots, active: false })
    expect(off.body).toMatchObject({ data: { usesTeamHours: true } })
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
    expect(await audited('advisor.availability_replaced')).toBe(2)
  })

  it('bloqueo del asesor: crear y borrar', async () => {
    const block = await admin.post<{ id: string }>(`/v1/team/${adminId}/blocks`, {
      startsAt: bogota(W.wed, '08:00').toISOString(),
      endsAt: bogota(W.wed, '10:30').toISOString(),
      note: 'Capacitación',
    })
    expect(block.status).toBe(201)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '10:30', last: '11:00' })
    const del = await admin.call('DELETE', `/v1/team/${adminId}/blocks/${block.body.data.id}`)
    expect(del.status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
  })

  it('horario de visitas del inmueble o proyecto: crear, editar, desactivar y borrar', async () => {
    const created = await admin.post<{ id: string }>('/v1/agenda/visit-schedules', {
      name: 'Sala de ventas Torre Norte',
      slots: [{ dayOfWeek: 4, startTime: '10:00', endTime: '13:00' }],
      propertyIds: [prop],
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    // Solo jueves 10–13 ∩ equipo 9–12 → jueves 10:00 a 11:00.
    expect(await offered(W.wed)).toEqual({ day: W.thu, first: '10:00', last: '11:00' })
    expect(await request(W.wed, '10:00')).toMatchObject({
      status: 409,
      body: { reason: 'outside_availability' },
    })
    const edit = (body: Record<string, unknown>) =>
      admin.call('PUT', `/v1/agenda/visit-schedules/${id}`, {
        json: { name: 'Sala de ventas Torre Norte', ...body },
      })
    expect(
      (await edit({ slots: [{ dayOfWeek: 3, startTime: '11:00', endTime: '12:00' }] })).status,
    ).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '11:00', last: '11:00' })
    // Desactivado: sus propiedades quedan sin restricción propia (sin borrarlo).
    expect((await edit({ slots: [], isActive: false })).status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
    expect(
      (await edit({ slots: [{ dayOfWeek: 5, startTime: '09:00', endTime: '12:00' }] })).status,
    ).toBe(200)
    expect((await offered(W.wed)).day).toBe(W.fri)
    expect((await admin.call('DELETE', `/v1/agenda/visit-schedules/${id}`)).status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
    expect(await audited('visit_schedule.updated')).toBe(3)
    expect(await audited('visit_schedule.deleted')).toBe(1)
  })

  it('el horario también se elige desde la ficha de la propiedad', async () => {
    const s = await admin.post<{ id: string }>('/v1/agenda/visit-schedules', {
      name: 'Apartamento modelo',
      slots: [{ dayOfWeek: 2, startTime: '09:00', endTime: '11:00' }],
    })
    const set = (visitScheduleId: string | null) =>
      admin.call('PUT', `/v1/properties/${prop}/visit-schedule`, { json: { visitScheduleId } })
    expect((await set(s.body.data.id)).status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.nextTue, first: '09:00', last: '10:00' })
    expect((await set(null)).status).toBe(200)
    expect(await offered(W.wed)).toEqual({ day: W.wed, first: '09:00', last: '11:00' })
  })

  it('fecha especial CERRADA: crear, desactivar y borrar', async () => {
    const put = (body: Record<string, unknown>) =>
      admin.call('PUT', `/v1/agenda/special-dates/${W.wed}`, { json: { kind: 'closed', ...body } })
    expect((await put({ note: 'Inventario' })).status).toBe(200)
    expect((await offered(W.wed)).day).toBe(W.thu)
    expect(await request(W.wed, '10:00')).toMatchObject({
      status: 409,
      body: { reason: 'closed_day' },
    })
    expect((await put({ isActive: false })).status).toBe(200)
    expect((await offered(W.wed)).day).toBe(W.wed)
    expect((await put({ isActive: true })).status).toBe(200)
    expect((await offered(W.wed)).day).toBe(W.thu)
    expect((await admin.call('DELETE', `/v1/agenda/special-dates/${W.wed}`)).status).toBe(200)
    expect((await offered(W.wed)).day).toBe(W.wed)
    expect(await audited('agenda.special_date_saved')).toBe(3)
  })

  it('APERTURA especial (un sábado de feria) con su horario', async () => {
    expect((await offered(SAT)).day).not.toBe(SAT)
    const res = await admin.call('PUT', `/v1/agenda/special-dates/${SAT}`, {
      json: { kind: 'open', startTime: '10:00', endTime: '12:00', note: 'Feria' },
    })
    expect(res.status).toBe(200)
    expect(await offered(SAT)).toEqual({ day: SAT, first: '10:00', last: '11:00' })
    expect(await request(SAT, '12:00')).toMatchObject({
      status: 409,
      body: { reason: 'outside_availability' },
    })
    const ok = await request(SAT, '10:00')
    expect(ok.status).toBe(201)
  })

  it('la vista del panel muestra lo mismo que ofrece el asistente', async () => {
    const res = await admin.get<{
      days: { date: string; status: string; windows: unknown[]; free: string[]; taken: number }[]
    }>(`/v1/agenda/preview?propertyId=${prop}&dateFrom=${W.wed}&days=4`)
    expect(res.status).toBe(200)
    // El panel usa el reloj real (el asistente, el de la prueba): se compara el horario efectivo;
    // los cupos libres con la misma regla los cubre `availability-layers.test.ts`.
    const byDate = new Map(res.body.data.days.map((d) => [d.date, d]))
    expect(byDate.get(SAT)?.windows).toEqual([{ start: '10:00', end: '12:00' }])
    expect(byDate.get(W.wed)?.windows).toEqual([{ start: '09:00', end: '12:00' }])
    expect(byDate.get(W.thu)?.windows).toEqual([{ start: '09:00', end: '12:00' }])
    for (const d of res.body.data.days) {
      expect(d.free.every((h) => h >= '09:00' && h <= '11:00')).toBe(true)
    }
  })

  it('sin sesión la agenda no se ve (401)', async () => {
    const anon = await t.app.request('/v1/agenda/special-dates')
    expect(anon.status).toBe(401)
  })
})
