import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { visitAt } from '../../support/agenda-time'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * SEC-27: la clave de servicio SOLA ya no basta para
 * actuar sobre un lead. Toda ruta de leads y citas exige además el turno firmado (`X-Bot-Turn`,
 * HMAC con una clave derivada de APP_ENCRYPTION_KEY, que el servicio de IA no tiene). Quien
 * tenga la clave de servicio filtrada solo ve el catálogo y la configuración pública.
 */

const SERVICE_KEY = 's'.repeat(40)
const PHONE = '+573001119001'
let t: TestApp
let A: string
let lead: string
let appt: string
let prop: string

const turnOf = (leadId: string, phone = PHONE, now = new Date(), ttl?: number) =>
  mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: A, leadId, conversationId: randomUUID(), phone },
    now,
    ttl,
  )

async function call(path: string, opts: { method?: string; body?: unknown; turn?: string } = {}) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${SERVICE_KEY}`,
    'X-Tenant-Id': A,
  }
  if (opts.turn) headers['X-Bot-Turn'] = opts.turn
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, notes) values (${A}, ${PHONE}, 'Ana', 'nota')
    returning id`
  lead = l?.id ?? ''
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${A}, 'Apto Turno', 'apartment', 'sale', 300000000, 'Medellín', 'Antioquia', ${['/media/x/t.jpg']})
    returning id`
  prop = p?.id ?? ''
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
    values (${A}, ${lead}, ${prop}, now() + interval '3 days', 'scheduled') returning id`
  appt = a?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

// una hora que la agenda acepta (día hábil, horario del equipo).
const when = () => visitAt(4)

/** Las 10 rutas que actúan sobre un lead, con un cuerpo válido para el lead de A. */
const leadRoutes = () => [
  { path: `get-lead-context?tenant_id=${A}&phone=${encodeURIComponent(PHONE)}` },
  { path: 'update-lead', body: { tenant_id: A, lead_id: lead, notes: 'intrusa', status: 'lost' } },
  {
    path: 'log-conversation',
    body: { tenant_id: A, lead_id: lead, message: { role: 'user', content: 'hola' } },
  },
  { path: 'log-property-views', body: { tenant_id: A, lead_id: lead, property_ids: [prop] } },
  {
    path: 'create-appointment',
    body: { tenant_id: A, lead_id: lead, property_id: prop, scheduled_at: when() },
  },
  { path: `get-appointments?tenant_id=${A}&lead_id=${lead}` },
  {
    path: 'cancel-appointment',
    method: 'PATCH',
    body: { tenant_id: A, appointment_id: appt, reason: 'x' },
  },
  { path: 'notify-appointment', body: { tenant_id: A, appointment_id: appt } },
  { path: 'create-escalation', body: { tenant_id: A, lead_id: lead, reason: 'Quiere un humano' } },
  { path: 'get-owner-availability', body: { tenant_id: A, property_id: prop, lead_id: lead } },
]

describe('SEC-27: la clave de servicio sin turno no toca leads ni citas', () => {
  it('las 10 rutas de lead responden el mismo 403 genérico y no cambian nada', async () => {
    const generic = {
      success: false,
      error: { code: 'FORBIDDEN', message: 'No tienes permiso para esta acción' },
    }
    for (const r of leadRoutes()) {
      const res = await call(r.path, { method: r.method, body: r.body })
      expect({ path: r.path, status: res.status }).toEqual({ path: r.path, status: 403 })
      expect(res.body).toEqual(generic)
    }
    const [row] = await t.admin<{ notes: string; status: string }[]>`
      select notes, status from public.leads where id = ${lead}`
    expect(row).toEqual({ notes: 'nota', status: 'new' })
    const [n] = await t.admin<{ a: number; e: number; m: number; v: number; st: string }[]>`
      select (select count(*)::int from public.appointments where tenant_id = ${A}) as a,
             (select count(*)::int from public.escalations where tenant_id = ${A}) as e,
             (select count(*)::int from public.messages where tenant_id = ${A}) as m,
             (select count(*)::int from public.lead_property_views where tenant_id = ${A}) as v,
             (select status from public.appointments where id = ${appt}) as st`
    expect(n).toEqual({ a: 1, e: 0, m: 0, v: 0, st: 'scheduled' })
  })

  it('un turno vencido o manipulado no vale (401)', async () => {
    const expired = turnOf(lead, PHONE, new Date(Date.now() - 3600_000), 60)
    const r = leadRoutes()[1]
    expect((await call(r?.path ?? '', { body: r?.body, turn: expired })).status).toBe(401)
    const forged = `${turnOf(lead).slice(0, -4)}AAAA`
    expect((await call(r?.path ?? '', { body: r?.body, turn: forged })).status).toBe(401)
  })

  it('con el turno del lead, las mismas rutas funcionan', async () => {
    const turn = turnOf(lead)
    for (const r of leadRoutes()) {
      const res = await call(r.path, { method: r.method, body: r.body, turn })
      expect({ path: r.path, ok: res.status < 300 }).toEqual({ path: r.path, ok: true })
    }
  })

  it('get-lead-context: el teléfono del turno con OTRO lead id no abre el contexto de Ana', async () => {
    const r = await call(`get-lead-context?tenant_id=${A}&phone=${encodeURIComponent(PHONE)}`, {
      turn: turnOf(randomUUID()),
    })
    expect(r.status).toBe(200)
    expect((r.body.data as { lead: unknown; conversation: unknown }).lead).toBeNull()
    expect(JSON.stringify(r.body)).not.toContain('Ana')
  })

  it('catálogo y configuración pública siguen sin turno', async () => {
    expect((await call('search-properties', { body: { tenant_id: A } })).status).toBe(200)
    const avail = await call('get-owner-availability', {
      body: { tenant_id: A, property_id: prop },
    })
    expect(avail.status).toBe(200)
    expect((await call('get-tenant-config', { body: { tenant_id: A } })).status).toBe(200)
    // retirada (cerraba conversaciones de otros leads con la sola clave de servicio).
    expect((await call('check-stale-conversations', { body: { tenant_id: A } })).status).toBe(404)
  })
})
