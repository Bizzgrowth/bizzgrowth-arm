import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
} from '../../../src/integrations/testing'
import { mintTurnToken } from '../../../src/modules/messaging/turn-token'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * El asistente de WhatsApp NUNCA ofrece ni agenda una propiedad que no esté `active`
 * (inactive, sold, rented), por ningún endpoint del bot-gateway. Dos tenants, cada estado, y el
 * cambio de estado aplica en la petición siguiente (sin caché).
 */

const SERVICE_KEY = 's'.repeat(40)
// «Reservada» tampoco se ofrece ni se agenda (la IA dice que está reservada).
const NOT_ACTIVE = ['reserved', 'inactive', 'sold', 'rented'] as const
const provider = fakeProvider('meta')

let t: TestApp
let A: string
let B: string
let leadA: string
let ownerA: string
/** Propiedades de A por estado inicial (todas exigen aprobación con horario lunes 09–12). */
const propA: Record<string, string> = {}
let propB: string

/** Próxima fecha (≥ 2 días) del lunes a las 10:00 locales, offset -05:00. */
function nextMonday10(): string {
  const d = new Date(Date.now() + 2 * 86_400_000)
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)}T10:00:00-05:00`
}

async function call(
  path: string,
  opts: { method?: string; body?: unknown; tenant?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> & { data: Record<string, unknown> } }> {
  const tenant = opts.tenant ?? A
  // SEC-27: como en un turno real, viaja el turno firmado del lead de A.
  const turn = mintTurnToken(
    t.deps.env.APP_ENCRYPTION_KEY,
    { tenantId: tenant, leadId: leadA, conversationId: randomUUID(), phone: '+573001239901' },
    new Date(),
  )
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenant,
      'X-Bot-Turn': turn,
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: (await res.json()) as never }
}

const setStatus = (id: string, status: string) =>
  t.admin`update public.properties set status = ${status} where id = ${id}`

async function insertProperty(
  tenant: string,
  title: string,
  status: string,
  ownerId: string | null,
) {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images, status)
    values (${tenant}, ${title}, 'apartment', 'sale', 420000000, 'Cali', 'Valle', ${ownerId},
            ${['/media/x/disp.jpg']}, ${status}) returning id`
  return p?.id ?? ''
}

async function appointment(propertyId: string, status = 'scheduled', lead = leadA, tenant = A) {
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status)
    values (${tenant}, ${lead}, ${propertyId}, now() + interval '3 days', ${status}) returning id`
  return a?.id ?? ''
}

beforeAll(async () => {
  t = await buildTestApp({ provider })
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  await connectDefaultChannel(t, A, 'meta')
  await t.admin`update public.users set phone = '+573009990101' where tenant_id = ${A}`
  const [o] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, requires_visit_approval)
    values (${A}, 'Dueño Cali', '+573004440101', true) returning id`
  ownerA = o?.id ?? ''
  await t.admin`insert into public.owner_availability (owner_id, tenant_id, day_of_week, start_time, end_time)
    values (${ownerA}, ${A}, 1, '09:00', '12:00')`
  for (const s of ['active', ...NOT_ACTIVE]) {
    propA[s] = await insertProperty(A, `Apto Cali ${s}`, s, ownerA)
  }
  propB = await insertProperty(B, 'Apto Cali otro tenant', 'active', null)
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values (${A}, '+573001239901', 'Lead Cali') returning id`
  leadA = l?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  await t.admin`delete from public.appointments where tenant_id in (${A}, ${B})`
  await t.admin`delete from public.availability_inquiries where tenant_id in (${A}, ${B})`
  for (const s of ['active', ...NOT_ACTIVE]) await setStatus(propA[s] ?? '', s)
})

const searchTitles = async (tenant = A) => {
  const r = await call('search-properties', {
    body: { tenant_id: tenant, filters: { city: 'cali' }, limit: 20 },
    tenant,
  })
  expect(r.status).toBe(200)
  return (r.body.data.properties as { title: string }[]).map((p) => p.title)
}

describe('B.1 search-properties solo ofrece `active`', () => {
  it('excluye inactive/sold/rented y nunca devuelve propiedades de otro tenant', async () => {
    expect(await searchTitles()).toEqual(['Apto Cali active'])
    expect(await searchTitles(B)).toEqual(['Apto Cali otro tenant'])
  })

  it.each(NOT_ACTIVE)('marcarla %s la saca de la búsqueda en la petición siguiente', async (s) => {
    await setStatus(propA.active ?? '', s)
    expect(await searchTitles()).toEqual([])
    const r = await call('search-properties', { body: { tenant_id: A, filters: { city: 'cali' } } })
    expect(r.body.data.total).toBe(0)
    // Reactivarla la devuelve de inmediato.
    await setStatus(propA.active ?? '', 'active')
    expect(await searchTitles()).toEqual(['Apto Cali active'])
  })
})

describe('B.5 create-appointment rechaza propiedades no activas', () => {
  it.each(NOT_ACTIVE)('%s → 409 PROPERTY_NOT_AVAILABLE, sin cita ni evento', async (s) => {
    const r = await call('create-appointment', {
      body: { tenant_id: A, lead_id: leadA, property_id: propA[s], scheduled_at: nextMonday10() },
    })
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({
      success: false,
      error: { code: 'PROPERTY_NOT_AVAILABLE' },
    })
    // de la reservada la IA dice que está reservada (no que se vendió o se retiró).
    expect((r.body.error as { message: string }).message).toContain(
      s === 'reserved' ? 'está reservada' : 'ya no está disponible',
    )
    const [n] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.appointments where property_id = ${propA[s] ?? ''}`
    expect(n?.n).toBe(0)
    const [inq] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.availability_inquiries where property_id = ${propA[s] ?? ''}`
    expect(inq?.n).toBe(0)
  })

  it('activa → 201; vendida después → la repetición es 409 (no dedup); otro tenant → 404', async () => {
    const body = {
      tenant_id: A,
      lead_id: leadA,
      property_id: propA.active,
      scheduled_at: nextMonday10(),
    }
    const ok = await call('create-appointment', { body })
    expect(ok.status).toBe(201)
    await setStatus(propA.active ?? '', 'sold')
    const again = await call('create-appointment', { body })
    expect(again.status).toBe(409)
    expect(again.body).toMatchObject({ error: { code: 'PROPERTY_NOT_AVAILABLE' } })
    const foreign = await call('create-appointment', { body: { ...body, property_id: propB } })
    expect(foreign.status).toBe(404)
  })

  it('activa pero OCULTADA a mano por la plataforma  → 409 y sin cita', async () => {
    const id = await insertProperty(A, 'Oculta por la plataforma', 'active', null)
    await t.admin`update public.properties set moderation_status = 'hidden' where id = ${id}`
    const r = await call('create-appointment', {
      body: { tenant_id: A, lead_id: leadA, property_id: id, scheduled_at: nextMonday10() },
    })
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({ error: { code: 'PROPERTY_NOT_AVAILABLE' } })
    const [n] = await t.admin<{ n: number }[]>`
      select count(*)::int as n from public.appointments where property_id = ${id}`
    expect(n?.n).toBe(0)
  })
})

describe('B.6 get-owner-availability', () => {
  it.each(NOT_ACTIVE)('%s → 409 PROPERTY_NOT_AVAILABLE y sin consulta al asesor', async (s) => {
    // Sin horarios: si estuviera activa, se consultaría al asesor.
    await t.admin`update public.owner_availability set is_active = false where owner_id = ${ownerA}`
    try {
      const r = await call('get-owner-availability', {
        body: { tenant_id: A, property_id: propA[s], lead_id: leadA },
      })
      expect(r.status).toBe(409)
      expect(r.body).toMatchObject({ success: false, error: { code: 'PROPERTY_NOT_AVAILABLE' } })
      if (s === 'reserved') {
        expect((r.body.error as { message: string }).message).toContain('está reservada')
      }
      const [inq] = await t.admin<{ n: number }[]>`
        select count(*)::int as n from public.availability_inquiries where tenant_id = ${A}`
      expect(inq?.n).toBe(0)
    } finally {
      await t.admin`update public.owner_availability set is_active = true where owner_id = ${ownerA}`
    }
  })

  it('activa → horarios; propiedad de otro tenant → 404 (igual que inexistente)', async () => {
    const r = await call('get-owner-availability', {
      body: { tenant_id: A, property_id: propA.active },
    })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ requires_approval: true })
    expect(
      (await call('get-owner-availability', { body: { tenant_id: A, property_id: propB } })).status,
    ).toBe(404)
  })
})

describe('contexto de citas: get-lead-context y get-appointments', () => {
  it('marcan la disponibilidad ACTUAL de la propiedad de cada cita', async () => {
    const aActive = await appointment(propA.active ?? '')
    const aSold = await appointment(propA.sold ?? '')
    const ctx = await call(`get-lead-context?tenant_id=${A}&phone=%2B573001239901`)
    const appts = ctx.body.data.appointments as { id: string; property_available: boolean }[]
    expect(appts.find((a) => a.id === aActive)?.property_available).toBe(true)
    expect(appts.find((a) => a.id === aSold)?.property_available).toBe(false)

    const list = await call(`get-appointments?tenant_id=${A}&lead_id=${leadA}`)
    const rows = list.body.data.appointments as { id: string; property: { available: boolean } }[]
    expect(rows.find((a) => a.id === aActive)?.property.available).toBe(true)
    expect(rows.find((a) => a.id === aSold)?.property.available).toBe(false)

    // El cambio aplica en la siguiente lectura.
    await setStatus(propA.active ?? '', 'rented')
    const again = await call(`get-lead-context?tenant_id=${A}&phone=%2B573001239901`)
    expect(
      (again.body.data.appointments as { id: string; property_available: boolean }[]).find(
        (a) => a.id === aActive,
      )?.property_available,
    ).toBe(false)
  })
})

describe('B.10 notify-appointment y B.9 cancel-appointment', () => {
  it.each(NOT_ACTIVE)('%s: aviso al asesor sí, solicitud al propietario NO', async (s) => {
    const appt = await appointment(propA.active ?? '', 'pending_approval')
    await setStatus(propA.active ?? '', s)
    const r = await call('notify-appointment', { body: { tenant_id: A, appointment_id: appt } })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ owner_notified: false, property_available: false })
    const names = provider.sent.map((m) => m.template?.name)
    expect(names).toContain('cita_agendada')
    expect(names).not.toContain('cita_visita_propietario')
    expect(provider.sent.some((m) => m.to.includes('3004440101'))).toBe(false)
  })

  it('activa: el propietario sí recibe la solicitud (sin regresión)', async () => {
    const appt = await appointment(propA.active ?? '', 'pending_approval')
    const r = await call('notify-appointment', { body: { tenant_id: A, appointment_id: appt } })
    expect(r.body.data).toMatchObject({ owner_notified: true, property_available: true })
  })

  it('cancelar una cita de una propiedad vendida sigue funcionando', async () => {
    const appt = await appointment(propA.sold ?? '')
    const r = await call('cancel-appointment', {
      method: 'PATCH',
      body: { tenant_id: A, appointment_id: appt, reason: 'ya se vendió' },
    })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ status: 'cancelled' })
  })
})
