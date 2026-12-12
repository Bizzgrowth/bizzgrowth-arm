import {
  type AppointmentCreateResult,
  type AppointmentItem,
  appointmentConflictDetailsSchema,
  appointmentCreateResultSchema,
  appointmentItemSchema,
  type OwnerAvailabilitySummary,
  type Paginated,
  paginatedSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { localParts } from '../../../src/modules/appointments/rules'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client
let leadA: string
let lead2: string
let propFree: string
let propApproval: string

const TZ = 'America/Bogota'

/** Fecha `YYYY-MM-DD` del próximo `dayOfWeek` (en Bogotá) a ≥ `minDays` días. */
function nextDay(dayOfWeek: number, minDays = 2): string {
  for (let i = minDays; i < minDays + 8; i++) {
    const d = new Date(Date.now() + i * 86_400_000)
    const p = localParts(d, TZ)
    if (p.dayOfWeek === dayOfWeek) return p.ymd
  }
  throw new Error('sin fecha')
}
const MONDAY = nextDay(1)
const TUESDAY = nextDay(2)
const at = (ymd: string, hhmm: string) => `${ymd}T${hhmm}:00-05:00`

async function invite(role: 'agent' | 'read_only') {
  const email = `${role}-${uniq()}@${TEST_DOMAIN}`
  await A.client.post<UserInviteResult>('/v1/users/invite', { email, fullName: role, role })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Usuario123ok',
  })
  const c = new Client(t.app)
  await c.signIn(email, 'Usuario123ok')
  return c
}

const events = (type: string) =>
  t.admin<{ payload: Record<string, unknown> }[]>`
    select payload from public.outbox_events where tenant_id = ${A.tenantId} and type = ${type}
    order by created_at`

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Citas A ${uniq()}`)
  B = await registerTenant(t.app, `Citas B ${uniq()}`)
  agentA = await invite('agent')
  readerA = await invite('read_only')
  const leads = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name) values
      (${A.tenantId}, '+573002220001', 'Laura'), (${A.tenantId}, '+573002220002', 'Mario')
    returning id`
  leadA = leads[0]?.id ?? ''
  lead2 = leads[1]?.id ?? ''
  const [owner] = await t.admin<{ id: string }[]>`
    insert into public.owners (tenant_id, name, phone, requires_visit_approval)
    values (${A.tenantId}, 'Doña Rosa', '+573002229999', true) returning id`
  await t.admin`
    insert into public.owner_availability (owner_id, tenant_id, day_of_week, start_time, end_time)
    values (${owner?.id ?? ''}, ${A.tenantId}, 1, '09:00', '12:00'),
           (${owner?.id ?? ''}, ${A.tenantId}, 3, '14:00', '17:00')`
  const props = await t.admin<{ id: string; title: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, owner_id, images)
    values (${A.tenantId}, 'Libre', 'apartment', 'sale', 300000000, 'Medellín', 'Antioquia', null, '{/media/x/1.jpg}'),
           (${A.tenantId}, 'Con aprobación', 'house', 'rent', 2500000, 'Medellín', 'Antioquia', ${owner?.id ?? ''}, '{}')
    returning id, title`
  propFree = props.find((p) => p.title === 'Libre')?.id ?? ''
  propApproval = props.find((p) => p.title === 'Con aprobación')?.id ?? ''
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('crear', () => {
  let first: AppointmentCreateResult

  it('sin aprobación → 201 scheduled, asesor por defecto (admin), outbox y auditoría', async () => {
    const res = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: leadA,
      propertyId: propFree,
      scheduledAt: at(TUESDAY, '15:00'),
      notes: 'Primera visita',
    })
    expect(res.status).toBe(201)
    first = appointmentCreateResultSchema.parse(res.body.data)
    expect(first).toMatchObject({
      status: 'scheduled',
      assignedTo: A.userId,
      deduplicated: false,
      durationMinutes: 60,
      lead: { id: leadA, name: 'Laura' },
      property: { id: propFree, coverImage: '/media/x/1.jpg' },
    })
    expect(first).not.toHaveProperty('approvalToken')
    expect((await events('appointment.created')).at(-1)?.payload).toEqual({
      appointmentId: first.id,
      requiresApproval: false,
      source: 'manual',
    })
    const [aud] = await t.admin`
      select 1 from public.audit_log where entity_id = ${first.id} and action = 'appointment.created'`
    expect(aud).toBeDefined()
  })

  it('fecha pasada → 400; lead de otro tenant → 400; read_only → 403', async () => {
    const past = await agentA.post('/v1/appointments', {
      leadId: leadA,
      scheduledAt: new Date(Date.now() - 3_600_000).toISOString(),
    })
    expect(past.status).toBe(400)
    expect(past.body.error.code).toBe('VALIDATION_ERROR')
    const [lb] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${B.tenantId}, '+573002220003') returning id`
    const cross = await agentA.post('/v1/appointments', {
      leadId: lb?.id,
      scheduledAt: at(TUESDAY, '16:00'),
    })
    expect(cross.status).toBe(400)
    const ro = await readerA.post('/v1/appointments', {
      leadId: leadA,
      scheduledAt: at(TUESDAY, '16:00'),
    })
    expect(ro.status).toBe(403)
  })

  it('deduplica ±24 h por lead+propiedad (200 con la existente); canceladas no cuentan', async () => {
    const dup = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: leadA,
      propertyId: propFree,
      scheduledAt: at(TUESDAY, '18:00'),
    })
    expect(dup.status).toBe(200)
    expect(dup.body.data).toMatchObject({ id: first.id, deduplicated: true })
    // Otra propiedad: no es duplicado.
    const other = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lead2,
      propertyId: propFree,
      scheduledAt: at(TUESDAY, '18:00'),
    })
    expect(other.status).toBe(201)
    await agentA.post(`/v1/appointments/${other.body.data.id}/cancel`, { notify: false })
    const again = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lead2,
      propertyId: propFree,
      scheduledAt: at(TUESDAY, '19:00'),
    })
    expect(again.status).toBe(201)
    expect(again.body.data.id).not.toBe(other.body.data.id)
  })

  it('carrera: dos creaciones simultáneas del mismo lead → una sola cita', async () => {
    const [lc] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${A.tenantId}, '+573002220004') returning id`
    const body = { leadId: lc?.id, scheduledAt: at(TUESDAY, '09:00') }
    const [r1, r2] = await Promise.all([
      agentA.post<AppointmentCreateResult>('/v1/appointments', body),
      A.client.post<AppointmentCreateResult>('/v1/appointments', body),
    ])
    expect([r1.status, r2.status].sort()).toEqual([200, 201])
    expect(r1.body.data.id).toBe(r2.body.data.id)
  })
})

describe('aprobación del propietario (zona America/Bogota)', () => {
  it('disponibilidad para el formulario', async () => {
    const res = await readerA.get<OwnerAvailabilitySummary>(
      `/v1/appointments/owner-availability?propertyId=${propApproval}`,
    )
    expect(res.body.data).toEqual({
      requiresApproval: true,
      ownerName: 'Doña Rosa',
      slots: [
        { day: 'Lunes', dayOfWeek: 1, start: '09:00', end: '12:00' },
        { day: 'Miércoles', dayOfWeek: 3, start: '14:00', end: '17:00' },
      ],
    })
    const free = await readerA.get<OwnerAvailabilitySummary>(
      `/v1/appointments/owner-availability?propertyId=${propFree}`,
    )
    expect(free.body.data).toEqual({ requiresApproval: false, ownerName: null, slots: [] })
    // 5.7: el alias y la ruta canónica responden exactamente lo mismo.
    for (const p of [propApproval, propFree]) {
      const alias = await readerA.get(`/v1/appointments/owner-availability?propertyId=${p}`)
      const canonical = await readerA.get(`/v1/properties/${p}/owner-availability`)
      expect(canonical.body.data).toEqual(alias.body.data)
    }
    expect(
      (await B.client.get(`/v1/appointments/owner-availability?propertyId=${propFree}`)).status,
    ).toBe(404)
  })

  it('fuera de franja → 409 con franjas; la misma hora en UTC también se rechaza', async () => {
    const out = await agentA.post('/v1/appointments', {
      leadId: lead2,
      propertyId: propApproval,
      scheduledAt: at(MONDAY, '13:00'),
    })
    expect(out.status).toBe(409)
    expect(out.body.error.code).toBe('CONFLICT')
    const details = appointmentConflictDetailsSchema.parse(out.body.error.details)
    expect(details.availableSlots).toHaveLength(2)
    // "10:00Z" es 05:00 en Bogotá: fuera de franja (v1 lo aceptaba leyendo el texto).
    const utc = await agentA.post('/v1/appointments', {
      leadId: lead2,
      propertyId: propApproval,
      scheduledAt: `${MONDAY}T10:00:00Z`,
    })
    expect(utc.status).toBe(409)
  })

  it('dentro de franja → pending_approval con token (no expuesto); 15:00Z = 10:00 local', async () => {
    const res = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lead2,
      propertyId: propApproval,
      scheduledAt: `${MONDAY}T15:00:00Z`,
    })
    expect(res.status).toBe(201)
    expect(res.body.data.status).toBe('pending_approval')
    expect(JSON.stringify(res.body)).not.toContain('approvalToken')
    const [row] = await t.admin<{ approval_token: string | null }[]>`
      select approval_token from public.appointments where id = ${res.body.data.id}`
    expect(row?.approval_token).toMatch(/^[0-9a-f-]{36}$/)
    expect((await events('appointment.created')).at(-1)?.payload).toMatchObject({
      appointmentId: res.body.data.id,
      requiresApproval: true,
    })
    // Decisión del propietario: aprobar → scheduled, token anulado, evento por propietario.
    const ok = await agentA.post<AppointmentItem>(`/v1/appointments/${res.body.data.id}/approval`, {
      decision: 'approve',
      notes: 'Confirmó por teléfono',
    })
    expect(ok.body.data.status).toBe('scheduled')
    expect(ok.body.data.notes).toContain('Aprobada por el propietario')
    const [after] = await t.admin<{ approval_token: string | null }[]>`
      select approval_token from public.appointments where id = ${res.body.data.id}`
    expect(after?.approval_token).toBeNull()
    expect((await events('appointment.confirmed')).at(-1)?.payload).toEqual({
      appointmentId: res.body.data.id,
      by: 'owner',
    })
    const again = await agentA.post(`/v1/appointments/${res.body.data.id}/approval`, {
      decision: 'reject',
    })
    expect(again.status).toBe(409)
  })

  it('skipOwnerApproval: agente → 403; admin → agenda directo fuera de franja', async () => {
    const [lx] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${A.tenantId}, '+573002220005') returning id`
    const body = {
      leadId: lx?.id,
      propertyId: propApproval,
      scheduledAt: at(MONDAY, '18:00'),
      skipOwnerApproval: true,
      status: 'confirmed',
    }
    expect((await agentA.post('/v1/appointments', body)).status).toBe(403)
    const res = await A.client.post<AppointmentCreateResult>('/v1/appointments', body)
    expect(res.status).toBe(201)
    expect(res.body.data.status).toBe('confirmed')
  })

  it('reprogramar a un inmueble con aprobación vuelve a pending_approval y reinicia recordatorios', async () => {
    const [ly] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${A.tenantId}, '+573002220006') returning id`
    const created = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: ly?.id,
      propertyId: propFree,
      scheduledAt: at(TUESDAY, '11:00'),
      // sin asesor, el panel toma el libre con menos visitas ese día (como el asistente);
      // aquí se fija el admin, que tiene la visita del lunes 10:00.
      assignedTo: A.userId,
    })
    const id = created.body.data.id
    await agentA.post(`/v1/appointments/${id}/confirm`)
    await t.admin`update public.appointments set reminder_24h_sent = true where id = ${id}`
    const out = await agentA.patch(`/v1/appointments/${id}`, {
      propertyId: propApproval,
      scheduledAt: at(MONDAY, '07:00'),
    })
    expect(out.status).toBe(409)
    // el lunes 10:00 el mismo asesor ya tiene otra visita (60 min + 15 de margen): 11:00
    // choca (409 SLOT_TAKEN con alternativas); 11:30 queda libre.
    const taken = await agentA.patch(`/v1/appointments/${id}`, {
      propertyId: propApproval,
      scheduledAt: at(MONDAY, '11:00'),
    })
    expect(taken.status).toBe(409)
    expect(taken.body.error.code).toBe('SLOT_TAKEN')
    const res = await agentA.patch<AppointmentItem>(`/v1/appointments/${id}`, {
      propertyId: propApproval,
      scheduledAt: at(MONDAY, '11:30'),
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      status: 'pending_approval',
      propertyId: propApproval,
      reminder24hSent: false,
    })
    expect(Date.parse(res.body.data.scheduledAt)).toBe(Date.parse(at(MONDAY, '11:30')))
    const past = await agentA.patch(`/v1/appointments/${id}`, {
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    })
    expect(past.status).toBe(400)
  })
})

describe('máquina de estados', () => {
  let id: string

  beforeAll(async () => {
    const [lz] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${A.tenantId}, '+573002220007') returning id`
    const res = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lz?.id,
      // lejos de las otras visitas del mismo asesor (un cupo, una cita).
      scheduledAt: at(TUESDAY, '13:30'),
      notes: 'Llevar llaves',
    })
    id = res.body.data.id
  })

  it('confirm → complete (agrega notas) → acciones posteriores 409', async () => {
    const conf = await agentA.post<AppointmentItem>(`/v1/appointments/${id}/confirm`)
    expect(conf.body.data.status).toBe('confirmed')
    expect((await agentA.post(`/v1/appointments/${id}/no-show`)).body.error.code).toBe(
      'INVALID_STATE',
    )
    const done = await agentA.post<AppointmentItem>(`/v1/appointments/${id}/complete`, {
      notes: 'Le gustó',
    })
    expect(done.body.data.status).toBe('completed')
    expect(done.body.data.notes).toBe('Llevar llaves\nLe gustó')
    for (const action of ['confirm', 'complete', 'cancel', 'escalate']) {
      const r = await agentA.post(`/v1/appointments/${id}/${action}`, {})
      expect(r.status).toBe(409)
      expect(r.body.error.code).toBe('INVALID_STATE')
    }
    expect((await agentA.patch(`/v1/appointments/${id}`, { notes: 'x' })).status).toBe(409)
    expect((await events('appointment.confirmed')).some((e) => e.payload.by === 'agent')).toBe(true)
    expect((await events('appointment.completed')).at(-1)?.payload).toEqual({ appointmentId: id })
  })

  it('cancelar con motivo (evento con notify), ya cancelada → 409; no-show en pasada; escalar', async () => {
    const [lw] = await t.admin<{ id: string }[]>`
      insert into public.leads (tenant_id, phone) values (${A.tenantId}, '+573002220008') returning id`
    const c = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lw?.id,
      scheduledAt: at(TUESDAY, '12:00'),
    })
    const cid = c.body.data.id
    const esc = await agentA.post<AppointmentItem>(`/v1/appointments/${cid}/escalate`, {
      reason: 'Cliente pide negociar',
    })
    expect(esc.body.data.status).toBe('escalated')
    const can = await agentA.post<AppointmentItem>(`/v1/appointments/${cid}/cancel`, {
      reason: 'Cliente viajó',
    })
    expect(can.body.data.status).toBe('cancelled')
    expect(can.body.data.notes).toContain('Cancelada: Cliente viajó')
    expect((await events('appointment.cancelled')).at(-1)?.payload).toEqual({
      appointmentId: cid,
      by: 'agent',
      reason: 'Cliente viajó',
    })
    const twice = await agentA.post(`/v1/appointments/${cid}/cancel`, {})
    expect(twice.status).toBe(409)
    // No-show: solo una cita ya ocurrida (se fuerza la fecha en la BD).
    const n = await agentA.post<AppointmentCreateResult>('/v1/appointments', {
      leadId: lw?.id,
      scheduledAt: at(MONDAY, '20:00'),
    })
    expect((await agentA.post(`/v1/appointments/${n.body.data.id}/no-show`)).status).toBe(409)
    await t.admin`update public.appointments set scheduled_at = now() - interval '2 hours' where id = ${n.body.data.id}`
    const ns = await agentA.post<AppointmentItem>(`/v1/appointments/${n.body.data.id}/no-show`)
    expect(ns.body.data.status).toBe('no_show')
  })
})

describe('listado, calendario, permisos y aislamiento', () => {
  it('lista con filtros y calendario por rango', async () => {
    const res = await readerA.get<Paginated<AppointmentItem>>('/v1/appointments?pageSize=100')
    expect(res.status).toBe(200)
    const page = paginatedSchema(appointmentItemSchema).parse(res.body.data)
    expect(page.total).toBeGreaterThanOrEqual(8)
    const sorted = page.items.map((i) => Date.parse(i.scheduledAt))
    expect(sorted).toEqual([...sorted].sort((a, b) => a - b))
    const cancelled = await readerA.get<Paginated<AppointmentItem>>(
      '/v1/appointments?status=cancelled,no_show',
    )
    expect(
      cancelled.body.data.items.every((i) => ['cancelled', 'no_show'].includes(i.status)),
    ).toBe(true)
    const byLead = await readerA.get<Paginated<AppointmentItem>>(`/v1/appointments?leadId=${leadA}`)
    expect(byLead.body.data.items.every((i) => i.leadId === leadA)).toBe(true)
    const from = `${TUESDAY}T00:00:00-05:00`
    const to = `${TUESDAY}T23:59:59-05:00`
    const cal = await readerA.get<{ items: AppointmentItem[] }>(
      `/v1/appointments/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    )
    expect(cal.status).toBe(200)
    expect(cal.body.data.items.length).toBeGreaterThan(0)
    expect(
      cal.body.data.items.every((i) => localParts(new Date(i.scheduledAt), TZ).ymd === TUESDAY),
    ).toBe(true)
    const bad = await readerA.get(
      `/v1/appointments/calendar?from=${encodeURIComponent(to)}&to=${encodeURIComponent(from)}`,
    )
    expect(bad.status).toBe(400)
    // 5.5: "sin asignar" también en el calendario (antes solo en la lista).
    const range = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    const unassigned = await readerA.get<{ items: AppointmentItem[] }>(
      `/v1/appointments/calendar?${range}&assignedTo=unassigned`,
    )
    expect(unassigned.status).toBe(200)
    expect(unassigned.body.data.items.every((i) => i.assignedTo === null)).toBe(true)
    expect(unassigned.body.data.items.length).toBe(
      cal.body.data.items.filter((i) => i.assignedTo === null).length,
    )
  })

  it('tenant B no ve ni modifica citas de A (404)', async () => {
    const list = await A.client.get<Paginated<AppointmentItem>>('/v1/appointments')
    const id = list.body.data.items[0]?.id ?? ''
    expect((await B.client.get(`/v1/appointments/${id}`)).status).toBe(404)
    expect((await B.client.patch(`/v1/appointments/${id}`, { notes: 'x' })).status).toBe(404)
    expect((await B.client.post(`/v1/appointments/${id}/cancel`, {})).status).toBe(404)
    expect(
      (await B.client.get<Paginated<AppointmentItem>>('/v1/appointments')).body.data.total,
    ).toBe(0)
    expect((await readerA.post(`/v1/appointments/${id}/confirm`)).status).toBe(403)
  })

  it('foto del lead: la ve quien ve los contactos; solo lectura la recibe en null', async () => {
    await t.admin`
      insert into public.contact_avatars (tenant_id, lead_id, status, thumb_key)
      values (${A.tenantId}, ${leadA}, 'ready', ${`t/${A.tenantId}/avatars/${leadA}-thumb.webp`})
      on conflict do nothing`
    const items = (await A.client.get<Paginated<AppointmentItem>>('/v1/appointments')).body.data
      .items
    const mine = items.find((a) => a.lead.id === leadA)
    expect(mine?.lead.avatarUrl).toMatch(new RegExp(`^/v1/leads/${leadA}/avatar\\?v=`))
    expect(mine?.lead.channel).toBe('whatsapp')
    const seen = (await readerA.get<Paginated<AppointmentItem>>('/v1/appointments')).body.data.items
    expect(seen.find((a) => a.lead.id === leadA)?.lead.avatarUrl).toBeNull()
  })
})
