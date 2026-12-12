import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { bogota, businessDay, businessDayAfter } from '../../support/agenda-time'
import { type Client, cleanupTestData, registerTenant, TEST_DOMAIN } from '../../support/int-app'

/*
 * «evitar que se puedan enviar 2 al mismo horario», agende la IA o una persona a mano.
 * Dos solicitudes SIMULTÁNEAS al mismo horario (IA+IA, IA+panel, panel+panel) dejan UNA sola
 * cita y la otra recibe el conflicto claro (`slot_taken` / 409 SLOT_TAKEN con alternativas).
 * Incluye el hueco que cerraba citas SIN inmueble y sin asesor elegido (los NULL no chocan
 * en la base): la agenda siempre asigna un asesor, así la EXCLUDE por asesor las cubre.
 * Con dos asesores, dos solicitudes a la misma hora quedan una con cada uno.
 * Relojes: el del asistente y el del panel son el real (días hábiles cercanos).
 */

const SERVICE_KEY = 's'.repeat(40)
const clock = testClock(new Date())
const provider = fakeProvider('meta')
const DAY1 = businessDay(2)
// Otro día distinto de DAY1 (un viernes, businessDay(2) y businessDay(3) caen ambos el lunes).
const DAY2 = businessDayAfter(DAY1)

let t: TestApp
let A: string
let admin: Client
let adminId: string
let prop: string
let n = 0

async function newLead(): Promise<string> {
  n += 1
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name)
    values (${A}, ${`+5730020${String(n).padStart(5, '0')}`}, ${`Cliente ${n}`}) returning id`
  return l?.id ?? ''
}

async function ia(lead: string, when: Date, propertyId?: string) {
  const res = await t.app.request('/internal/bot/create-appointment', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A,
      'X-Bot-Turn': mintTurnToken(
        t.deps.env.APP_ENCRYPTION_KEY,
        { tenantId: A, leadId: lead, conversationId: crypto.randomUUID(), phone: '' },
        clock.now(),
      ),
    },
    body: JSON.stringify({
      tenant_id: A,
      lead_id: lead,
      scheduled_at: when.toISOString(),
      ...(propertyId ? { property_id: propertyId } : {}),
    }),
  })
  return { via: 'ia', status: res.status, body: (await res.json()) as Record<string, unknown> }
}

async function panel(lead: string, when: Date, extra: Record<string, unknown> = {}) {
  const res = await admin.post<{ assignedTo: string | null }>('/v1/appointments', {
    leadId: lead,
    scheduledAt: when.toISOString(),
    ...extra,
  })
  return { via: 'panel', status: res.status, body: res.body as unknown as Record<string, unknown> }
}

type Result = Awaited<ReturnType<typeof ia>>

/** Una ganó (201) y la otra recibió el conflicto claro; en la base queda UNA sola cita. */
async function expectOneWinner(results: Result[], when: Date) {
  const statuses = results.map((r) => r.status).sort()
  expect(statuses).toEqual([201, 409])
  const lost = results.find((r) => r.status === 409)
  if (lost?.via === 'ia') {
    expect(lost.body).toMatchObject({ reason: 'slot_taken', error: { code: 'SLOT_TAKEN' } })
  } else {
    expect(lost?.body).toMatchObject({
      error: { code: 'SLOT_TAKEN', details: { reason: 'slot_taken' } },
    })
  }
  const [row] = await t.admin<{ n: number }[]>`
    select count(*)::int as n from public.appointments
    where tenant_id = ${A} and scheduled_at = ${when.toISOString()}
      and status in ('scheduled', 'confirmed', 'pending_approval')`
  expect(row?.n).toBe(1)
}

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  const a = await registerTenant(t.app)
  A = a.tenantId
  admin = a.client
  adminId = a.userId
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${A}, 'Casa Chicó', 'house', 'sale', 900000000, 'Bogotá', 'Cundinamarca', ${['/media/x/1.jpg']})
    returning id`
  prop = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('un horario, una cita (un solo asesor)', () => {
  it('IA + IA al mismo horario SIN inmueble: una sola cita', async () => {
    const when = bogota(DAY1, '09:00')
    await expectOneWinner(
      await Promise.all([ia(await newLead(), when), ia(await newLead(), when)]),
      when,
    )
  })

  it('IA + panel al mismo horario: una sola cita', async () => {
    const when = bogota(DAY1, '11:00')
    await expectOneWinner(
      await Promise.all([ia(await newLead(), when, prop), panel(await newLead(), when)]),
      when,
    )
  })

  it('panel + panel al mismo horario sin asesor elegido: una sola cita', async () => {
    const when = bogota(DAY1, '14:00')
    await expectOneWinner(
      await Promise.all([panel(await newLead(), when), panel(await newLead(), when)]),
      when,
    )
  })

  it('el panel nunca deja una visita sin asesor («automático» elige al libre)', async () => {
    const when = bogota(DAY1, '16:00')
    const r = await panel(await newLead(), when, { assignedTo: null })
    expect(r.status).toBe(201)
    expect((r.body.data as { assignedTo: string | null }).assignedTo).toBe(adminId)
    const [row] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.appointments
      where tenant_id = ${A} and assigned_to is null and status <> 'cancelled'`
    expect(row?.n).toBe(0)
  })
})

describe('con dos asesores', () => {
  it('dos solicitudes simultáneas a la misma hora quedan una con cada asesor', async () => {
    const invited = await admin.post<{ user: { id: string } }>('/v1/users/invite', {
      email: `asesora-${crypto.randomUUID().slice(0, 8)}@${TEST_DOMAIN}`,
      fullName: 'Asesora Dos',
      role: 'agent',
    })
    expect(invited.status).toBe(201)
    await t.admin`update public.users set is_active = true where id = ${invited.body.data.user.id}`
    const when = bogota(DAY2, '10:00')
    const results = await Promise.all([ia(await newLead(), when), ia(await newLead(), when)])
    expect(results.map((r) => r.status)).toEqual([201, 201])
    const rows = await t.admin<{ assigned_to: string }[]>`
      select assigned_to from public.appointments
      where tenant_id = ${A} and scheduled_at = ${when.toISOString()}`
    expect(new Set(rows.map((r) => r.assigned_to)).size).toBe(2)
    // Una tercera al mismo horario ya no cabe: conflicto claro.
    const third = await ia(await newLead(), when)
    expect(third.status).toBe(409)
    expect(third.body.reason).toBe('slot_taken')
  })

  // la carrera real. Dos solicitudes que eligen al mismo asesor chocan en la EXCLUDE; si la
  // base resuelve el choque como interbloqueo (40P01), el perdedor reintentaba sin ver aún la cita
  // ganadora (sin commit), volvía a elegir al mismo asesor y terminaba con un 409 con otro asesor libre.
  it('rondas de solicitudes simultáneas: nunca dos citas de un asesor a la misma hora, nunca 5xx', async () => {
    const advisors = 3
    for (let k = 0; k < advisors; k++) {
      const invited = await admin.post<{ user: { id: string } }>('/v1/users/invite', {
        email: `ronda-${k}-${crypto.randomUUID().slice(0, 8)}@${TEST_DOMAIN}`,
        fullName: `Asesor Ronda ${k}`,
        role: 'agent',
      })
      expect(invited.status).toBe(201)
      await t.admin`update public.users set is_active = true where id = ${invited.body.data.user.id}`
    }
    const [staff] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.users where tenant_id = ${A} and is_active`
    const capacity = staff?.n ?? 0
    expect(capacity).toBeGreaterThanOrEqual(3)
    // Un día distinto por ronda, sin los de las pruebas anteriores (el horizonte de la agenda es corto).
    const days = [...new Set([4, 5, 6, 7, 8, 9].map((k) => businessDay(k)))]
      .filter((d) => d !== DAY1 && d !== DAY2)
      .slice(0, 3)
    expect(days).toHaveLength(3)
    for (const day of days) {
      const hm = '10:00'
      const when = bogota(day, hm)
      const requests = capacity + 2
      const leads = await Promise.all(Array.from({ length: requests }, () => newLead()))
      const results = await Promise.all(
        leads.map((l, j) => (j % 3 === 0 ? panel(l, when) : ia(l, when))),
      )
      const label = `${hm}: ${JSON.stringify(results.map((r) => [r.status, r.body.reason ?? r.body.error]))}`
      expect(
        results.filter((r) => r.status >= 500),
        label,
      ).toEqual([])
      expect(results.filter((r) => r.status === 201).length, label).toBe(capacity)
      expect(results.filter((r) => r.status === 409).length, label).toBe(requests - capacity)
      const rows = await t.admin<{ assigned_to: string }[]>`
        select assigned_to from public.appointments
        where tenant_id = ${A} and scheduled_at = ${when.toISOString()}
          and status in ('scheduled', 'confirmed', 'pending_approval')`
      expect(new Set(rows.map((r) => r.assigned_to)).size, label).toBe(rows.length)
    }
  })
})
