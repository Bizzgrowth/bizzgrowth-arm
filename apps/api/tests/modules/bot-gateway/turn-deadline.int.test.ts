import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { mintTurnToken, type TurnMode } from '../../../src/modules/messaging/turn-token'
import { visitAt } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * (ASISTENTE-CONFIGURABLE.md §10–§11) en la pasarela del bot:
 *  - el `turn_token` lleva el plazo de la API (`deadline`): pasado, toda ESCRITURA responde 409
 *    `TURN_EXPIRED` sin efectos (la API ya respondió la contingencia); las lecturas siguen;
 *  - `mode: 'test'` (chat de prueba): las escrituras se ejecutan de verdad (validan cupo,
 *    propiedad activa…) dentro de una transacción que se deshace: `simulated: true` y ninguna
 *    fila nueva, también con el lead y la conversación ficticios del chat de prueba.
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001119555'
let t: TestApp
let A: string
let B: string
let lead: string
let conv: string
let prop: string

/** Reloj de la app (el de la pasarela): fijo en las pruebas. */
const clockNow = () => t.deps.integrations.clock.now().getTime()

const turnOf = (
  o: { leadId?: string; conversationId?: string; deadline?: number | null; mode?: TurnMode } = {},
) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    {
      tenantId: A,
      leadId: o.leadId ?? lead,
      conversationId: o.conversationId ?? conv,
      phone: PHONE,
      mode: o.mode ?? 'live',
      deadline: o.deadline ?? null,
    },
    new Date(),
  )

async function call(path: string, body: unknown, turn: string, method = 'POST') {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A,
      'X-Bot-Turn': turn,
    },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

async function counts() {
  const [n] = await t.admin<
    { a: number; e: number; m: number; l: number; c: number; o: number; notes: string | null }[]
  >`
    select (select count(*)::int from public.appointments where tenant_id = ${A}) as a,
           (select count(*)::int from public.escalations where tenant_id = ${A}) as e,
           (select count(*)::int from public.messages where tenant_id = ${A}) as m,
           (select count(*)::int from public.leads where tenant_id = ${A}) as l,
           (select count(*)::int from public.conversations where tenant_id = ${A}) as c,
           (select count(*)::int from public.outbox_events where tenant_id = ${A}) as o,
           (select notes from public.leads where id = ${lead}) as notes`
  return n
}

// una hora que la agenda acepta (día hábil, horario del equipo).
const when = () => visitAt(4)

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, notes) values (${A}, ${PHONE}, 'Ana', 'nota')
    returning id`
  lead = l?.id ?? ''
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id) values (${A}, ${lead}) returning id`
  conv = c?.id ?? ''
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${A}, 'Apto Plazo', 'apartment', 'sale', 300000000, 'Medellín', 'Antioquia')
    returning id`
  prop = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const writes = () => [
  {
    path: 'create-appointment',
    body: { tenant_id: A, lead_id: lead, property_id: prop, scheduled_at: when() },
  },
  { path: 'create-escalation', body: { tenant_id: A, lead_id: lead, reason: 'Quiere un humano' } },
  { path: 'update-lead', body: { tenant_id: A, lead_id: lead, notes: 'tardía' } },
  {
    path: 'log-conversation',
    body: { tenant_id: A, lead_id: lead, message: { role: 'user', content: 'hola' } },
  },
]

describe('TURN_EXPIRED: el plazo del turno vence y la pasarela no escribe nada', () => {
  it('toda escritura con el plazo vencido → 409 TURN_EXPIRED, sin filas ni eventos', async () => {
    const before = await counts()
    const expired = turnOf({ deadline: clockNow() - 1000 })
    for (const w of writes()) {
      const res = await call(w.path, w.body, expired)
      expect({
        path: w.path,
        status: res.status,
        code: (res.body.error as { code: string }).code,
      }).toEqual({ path: w.path, status: 409, code: 'TURN_EXPIRED' })
    }
    expect(await counts()).toEqual(before)
  })

  it('las lecturas siguen respondiendo con el plazo vencido', async () => {
    const expired = turnOf({ deadline: clockNow() - 1000 })
    const search = await call('search-properties', { tenant_id: A }, expired)
    expect(search.status).toBe(200)
    const hist = await call('search-history', { tenant_id: A, query: 'hola' }, expired)
    expect(hist.status).toBe(200)
  })

  it('dentro del plazo la misma escritura funciona (y cuenta)', async () => {
    const live = turnOf({ deadline: clockNow() + 60_000 })
    const res = await call(
      'create-escalation',
      { tenant_id: A, lead_id: lead, reason: 'Quiere un humano' },
      live,
    )
    expect(res.status).toBe(201)
    expect(res.body.simulated).toBeUndefined()
    const [n] = await t.admin<{ e: number }[]>`
      select count(*)::int as e from public.escalations where tenant_id = ${A}`
    expect(n?.e).toBe(1)
  })

  it('una credencial sin plazo (anterior al plazo) sigue valiendo', async () => {
    const res = await call(
      'update-lead',
      { tenant_id: A, lead_id: lead, notes: 'nota' },
      turnOf({ deadline: null }),
    )
    expect(res.status).toBe(200)
  })
})

describe('modo prueba: escrituras reales que se deshacen (`simulated: true`)', () => {
  it('con el lead real: crea la cita y la escalación "de verdad" pero no queda nada', async () => {
    const before = await counts()
    const test = turnOf({ mode: 'test', deadline: clockNow() + 60_000 })
    for (const w of writes()) {
      const res = await call(w.path, w.body, test)
      expect({ path: w.path, ok: res.status < 300, simulated: res.body.simulated }).toEqual({
        path: w.path,
        ok: true,
        simulated: true,
      })
    }
    expect(await counts()).toEqual(before)
  })

  it('con el lead y la conversación FICTICIOS del chat de prueba: valida y no deja filas', async () => {
    const before = await counts()
    const fakeLead = randomUUID()
    const fakeConv = randomUUID()
    const test = turnOf({ mode: 'test', leadId: fakeLead, conversationId: fakeConv })
    const appt = await call(
      'create-appointment',
      { tenant_id: A, lead_id: fakeLead, property_id: prop, scheduled_at: when() },
      test,
    )
    expect(appt.status).toBe(201)
    expect(appt.body.simulated).toBe(true)
    // La validación es real: una propiedad que no existe sigue siendo 404.
    const missing = await call(
      'create-appointment',
      { tenant_id: A, lead_id: fakeLead, property_id: randomUUID(), scheduled_at: when() },
      test,
    )
    expect(missing.status).toBe(404)
    const esc = await call(
      'create-escalation',
      { tenant_id: A, lead_id: fakeLead, reason: 'Quiere un humano' },
      test,
    )
    expect(esc.status).toBe(201)
    // El aviso al propietario/asesor ni se intenta: respuesta simulada.
    const notice = await call(
      'notify-appointment',
      { tenant_id: A, appointment_id: randomUUID() },
      test,
    )
    expect(notice).toMatchObject({ status: 200, body: { simulated: true } })
    expect(await counts()).toEqual(before)
    const [ghost] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.leads where id = ${fakeLead}`
    expect(ghost?.n).toBe(0)
  })

  it('el modo prueba no abre otra inmobiliaria: el turno de A no vale con X-Tenant-Id de B', async () => {
    const res = await t.app.request('/internal/bot/update-lead', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SERVICE_KEY}`,
        'X-Tenant-Id': B,
        'X-Bot-Turn': turnOf({ mode: 'test' }),
      },
      body: JSON.stringify({ tenant_id: B, lead_id: lead, notes: 'x' }),
    })
    expect(res.status).toBe(403)
  })
})
