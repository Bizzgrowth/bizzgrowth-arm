import {
  type AppointmentItem,
  appointmentItemSchema,
  type Paginated,
  type PropertyDetail,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  buildTestApp,
  connectDefaultChannel,
  fakeProvider,
  type TestApp,
  testClock,
} from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import {
  Client,
  cleanupTestData,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

/*
 * Al pasar una propiedad de `active` a inactiva/vendida/arrendada, las citas futuras
 * abiertas NO se cancelan; se avisa al asesor (outbox → WhatsApp o correo) y la API marca cada
 * cita con `propertyUnavailable`. Dos tenants: A con canal de WhatsApp, B sin canal (correo).
 */

const DAY = 86_400_000
let t: TestApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentId: string
let agent: Client
const provider = fakeProvider('evolution')
const clock = testClock()
const ADMIN_PHONE = '+573009990101'
const AGENT_PHONE = '+573009990102'

async function inviteAgent() {
  const email = `agente-${uniq()}@${TEST_DOMAIN}`
  const res = await A.client.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: 'Agente Ana',
    role: 'agent',
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Rio-Cauca-Amanecer-77',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Rio-Cauca-Amanecer-77')
  const [u] = await t.admin<{ id: string }[]>`select id from public.users where email = ${email}`
  if (!res.body.success || !u) throw new Error('invitación falló')
  return { id: u.id, client: c }
}

async function property(tenantId: string, title: string, status = 'active') {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_code, property_type, operation_type, price, city, state, status)
    values (${tenantId}, ${title}, ${`P-${uniq()}`}, 'apartment', 'sale', 300000000, 'Medellín', 'Antioquia', ${status})
    returning id`
  return p?.id ?? ''
}

// un cupo, una cita (EXCLUDE por inmueble y asesor): cada cita de prueba en su propia hora.
let slot = 0
async function appointment(
  tenantId: string,
  propertyId: string,
  opts: { inDays: number; status?: string; assignedTo?: string | null; name?: string },
) {
  const [l] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name)
    values (${tenantId}, ${`+57300${Math.floor(1_000_000 + Math.random() * 8_999_999)}`}, ${opts.name ?? 'Cliente'})
    returning id`
  const [a] = await t.admin<{ id: string }[]>`
    insert into public.appointments (tenant_id, lead_id, property_id, scheduled_at, status, assigned_to)
    values (${tenantId}, ${l?.id ?? ''}, ${propertyId}, ${new Date(Date.now() + opts.inDays * DAY + ++slot * 2 * 3_600_000).toISOString()},
            ${opts.status ?? 'scheduled'}, ${opts.assignedTo ?? null})
    returning id`
  return a?.id ?? ''
}

const events = (tenantId: string, propertyId: string) =>
  t.admin<{ payload: Record<string, unknown> }[]>`
    select payload from public.outbox_events
    where tenant_id = ${tenantId} and type = 'property.deactivated' and payload->>'propertyId' = ${propertyId}
    order by created_at`

async function getAppt(c: Client, id: string): Promise<AppointmentItem> {
  const res = await c.get<AppointmentItem>(`/v1/appointments/${id}`)
  expect(res.status).toBe(200)
  return appointmentItemSchema.parse(res.body.data)
}

/** El outbox toma los eventos con `available_at <= now` del reloj de prueba. */
function dispatch() {
  clock.set(new Date(Date.now() + 1_000))
  return dispatchOutbox(t.deps)
}

const setStatus = (c: Client, id: string, status: string) =>
  c.patch<PropertyDetail>(`/v1/properties/${id}`, { status })

beforeAll(async () => {
  t = await buildTestApp({ provider, clock })
  A = await registerTenant(t.app, `Aviso A ${uniq()}`)
  B = await registerTenant(t.app, `Aviso B ${uniq()}`)
  await connectDefaultChannel(t, A.tenantId, 'evolution')
  const ag = await inviteAgent()
  agentId = ag.id
  agent = ag.client
  await t.admin`update public.users set phone = ${ADMIN_PHONE} where id = ${A.userId}`
  await t.admin`update public.users set phone = ${AGENT_PHONE} where id = ${agentId}`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

beforeEach(async () => {
  provider.clear()
  clock.set(new Date())
  await t.admin`update public.outbox_events set processed_at = now()
    where tenant_id in (${A.tenantId}, ${B.tenantId}) and processed_at is null`
})

describe('propiedad que deja de estar activa con citas futuras', () => {
  it('no cancela las citas, las marca y avisa a cada asesor con SUS citas', async () => {
    const pid = await property(A.tenantId, 'Apto Laureles 46')
    const aAgent = await appointment(A.tenantId, pid, {
      inDays: 2,
      assignedTo: agentId,
      name: 'Laura',
    })
    const aAdmin = await appointment(A.tenantId, pid, {
      inDays: 3,
      status: 'confirmed',
      assignedTo: A.userId,
      name: 'Mario',
    })
    // Sin asesor → al contacto de visitas / administrador.
    const aNone = await appointment(A.tenantId, pid, {
      inDays: 4,
      status: 'pending_approval',
      name: 'Sofía',
    })
    const past = await appointment(A.tenantId, pid, { inDays: -1, name: 'Pasada' })
    const cancelled = await appointment(A.tenantId, pid, {
      inDays: 5,
      status: 'cancelled',
      name: 'Cancelada',
    })
    // Tenant B: su propiedad y su cita no se tocan.
    const pidB = await property(B.tenantId, 'Casa B 46')
    const apptB = await appointment(B.tenantId, pidB, { inDays: 2, name: 'Cliente B' })

    const res = await setStatus(A.client, pid, 'sold')
    expect(res.status).toBe(200)
    // `at` = momento del cambio (idempotencia del aviso al propietario al reservar).
    expect((await events(A.tenantId, pid)).map((e) => e.payload)).toEqual([
      { propertyId: pid, reason: 'manual', status: 'sold', at: expect.any(String) },
    ])
    expect(await events(B.tenantId, pidB)).toHaveLength(0)

    // Las citas siguen en su estado: la decisión con el cliente es del asesor.
    const rows = await t.admin<{ id: string; status: string }[]>`
      select id, status from public.appointments where id in (${aAgent}, ${aAdmin}, ${aNone})`
    expect(rows.map((r) => r.status).sort()).toEqual(['confirmed', 'pending_approval', 'scheduled'])

    for (const id of [aAgent, aAdmin, aNone]) {
      const item = await getAppt(A.client, id)
      expect(item.propertyUnavailable).toBe(true)
      expect(item.property?.status).toBe('sold')
    }
    expect((await getAppt(A.client, past)).propertyUnavailable).toBe(false)
    expect((await getAppt(A.client, cancelled)).propertyUnavailable).toBe(false)
    expect((await getAppt(B.client, apptB)).propertyUnavailable).toBe(false)
    // B no ve las citas de A (mismo 404 que inexistente).
    expect((await B.client.get(`/v1/appointments/${aAgent}`)).status).toBe(404)

    // Listado filtrable para la ficha de la propiedad.
    const qs = new URLSearchParams({
      propertyId: pid,
      status: 'scheduled,confirmed,pending_approval',
      dateFrom: new Date().toISOString(),
    })
    const list = await A.client.get<Paginated<AppointmentItem>>(`/v1/appointments?${qs}`)
    expect(list.body.success && list.body.data.items.map((i) => i.id)).toEqual([
      aAgent,
      aAdmin,
      aNone,
    ])

    const r = await dispatch()
    expect(r.failed + r.dead).toBe(0)
    const texts = provider.sent.filter((s) => s.kind === 'text')
    expect(texts.map((s) => s.to).sort()).toEqual([ADMIN_PHONE, AGENT_PHONE].sort())
    const toAgent = texts.find((s) => s.to === AGENT_PHONE)?.text ?? ''
    const toAdmin = texts.find((s) => s.to === ADMIN_PHONE)?.text ?? ''
    expect(toAgent).toContain('Apto Laureles 46')
    expect(toAgent).toContain('vendida')
    expect(toAgent).toContain('1 visita futura')
    expect(toAgent).toContain('Laura')
    expect(toAgent).not.toContain('Mario')
    expect(toAgent).toContain(`/properties/${pid}`)
    expect(toAdmin).toContain('2 visitas futuras')
    expect(toAdmin).toContain('Mario')
    expect(toAdmin).toContain('Sofía')
    for (const txt of [toAgent, toAdmin]) {
      expect(txt).not.toContain('Pasada')
      expect(txt).not.toContain('Cancelada')
      expect(txt).not.toContain('Cliente B')
    }

    // Entre estados no activos no se repite el aviso.
    expect((await setStatus(A.client, pid, 'rented')).status).toBe(200)
    expect(await events(A.tenantId, pid)).toHaveLength(1)

    // Vuelve a `active` → sin evento y el indicador desaparece.
    expect((await setStatus(A.client, pid, 'active')).status).toBe(200)
    expect(await events(A.tenantId, pid)).toHaveLength(1)
    expect((await getAppt(A.client, aAgent)).propertyUnavailable).toBe(false)
  })

  it('si la propiedad volvió a activa antes de procesar el evento, no avisa', async () => {
    const pid = await property(A.tenantId, 'Apto que vuelve')
    await appointment(A.tenantId, pid, { inDays: 2, assignedTo: agentId })
    await setStatus(A.client, pid, 'inactive')
    await setStatus(A.client, pid, 'active')
    await dispatch()
    expect(provider.sent).toHaveLength(0)
  })

  it('sin citas futuras no avisa (el cambio lo hace un agente: el evento sale igual)', async () => {
    const pid = await property(A.tenantId, 'Apto sin citas')
    await appointment(A.tenantId, pid, { inDays: -2 })
    expect((await setStatus(agent, pid, 'inactive')).status).toBe(200)
    expect(await events(A.tenantId, pid)).toHaveLength(1)
    await dispatch()
    expect(provider.sent).toHaveLength(0)
  })

  it('el aviso del propietario (owner_unavailable) también lista las citas que quedan', async () => {
    const pid = await property(A.tenantId, 'Apto del propietario', 'inactive')
    await appointment(A.tenantId, pid, { inDays: 2, assignedTo: agentId, name: 'Rosa' })
    await t.admin`insert into public.outbox_events (tenant_id, type, payload) values
      (${A.tenantId}, 'property.deactivated', ${t.admin.json({ propertyId: pid, reason: 'owner_unavailable' })})`
    await dispatch()
    const txt = provider.sent.find((s) => s.to === AGENT_PHONE)?.text ?? ''
    expect(txt).toContain('el propietario indicó que ya no está disponible')
    expect(txt).toContain('Rosa')
  })

  it('tenant sin canal de WhatsApp: el aviso llega por correo al administrador', async () => {
    const pid = await property(B.tenantId, 'Bodega B 46')
    await appointment(B.tenantId, pid, { inDays: 3, name: 'Cliente correo' })
    const before = t.outbox.length
    expect((await setStatus(B.client, pid, 'inactive')).status).toBe(200)
    await dispatch()
    expect(provider.sent).toHaveLength(0)
    const mails = t.outbox.slice(before).filter((m) => m.to === B.email)
    expect(mails).toHaveLength(1)
    expect(mails[0]?.subject).toBe('Revisa 1 visita: Bodega B 46 ya no está disponible')
    expect(mails[0]?.text).toContain('Cliente correo')
  })
})
