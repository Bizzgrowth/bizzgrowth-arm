import {
  type AgendaPreview,
  agendaPreviewSchema,
  type SpecialDate,
  type UserInviteResult,
  type VisitSchedule,
  visitScheduleSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDaysYmd } from '../../../src/modules/appointments/slot-time'
import { bogota, businessDay } from '../../support/agenda-time'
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

/*
 * CRUD de la agenda configurable con paridad de permisos (PERMISOS.md) y aislamiento:
 * horarios de visita (`properties:write`: admin y asesor), fechas especiales (lee el equipo,
 * edita el admin), bloqueos propios del asesor y la vista combinada. Recurso de otra inmobiliaria
 * = mismo 404 que inexistente.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agent: Client
let reader: Client
let propA: string
let propB: string
const DAY = businessDay(2)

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

async function property(tenantId: string, title: string) {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${tenantId}, ${title}, 'apartment', 'sale', 300000000, 'Cali', 'Valle') returning id`
  return p?.id ?? ''
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Agenda CRUD A ${uniq()}`)
  B = await registerTenant(t.app, `Agenda CRUD B ${uniq()}`)
  agent = await invite('agent')
  reader = await invite('read_only')
  propA = await property(A.tenantId, 'Unidad 101')
  propB = await property(B.tenantId, 'Unidad de B')
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const SLOTS = [{ dayOfWeek: 6, startTime: '09:00', endTime: '13:00' }]

describe('horarios de visita', () => {
  let id: string

  it('el asesor crea uno para varias unidades; solo lectura lo ve pero no lo edita', async () => {
    const res = await agent.post<VisitSchedule>('/v1/agenda/visit-schedules', {
      name: 'Sala de ventas',
      slots: SLOTS,
      propertyIds: [propA],
    })
    expect(res.status).toBe(201)
    const s = visitScheduleSchema.parse(res.body.data)
    id = s.id
    expect(s).toMatchObject({ isActive: true, properties: [{ id: propA, title: 'Unidad 101' }] })
    const list = await reader.get<{ items: VisitSchedule[] }>('/v1/agenda/visit-schedules')
    expect(list.body.data.items.map((i) => i.id)).toEqual([id])
    expect((await reader.post('/v1/agenda/visit-schedules', { name: 'X', slots: [] })).status).toBe(
      403,
    )
  })

  it('validación: nombre repetido, franjas que se cruzan y propiedad ajena → 400', async () => {
    const dup = await A.client.post('/v1/agenda/visit-schedules', {
      name: 'Sala de ventas',
      slots: [],
    })
    expect(dup.status).toBe(400)
    const cross = await A.client.post('/v1/agenda/visit-schedules', {
      name: 'Cruce',
      slots: [...SLOTS, { dayOfWeek: 6, startTime: '12:00', endTime: '14:00' }],
    })
    expect(cross.status).toBe(400)
    const foreign = await A.client.post('/v1/agenda/visit-schedules', {
      name: 'Ajena',
      slots: SLOTS,
      propertyIds: [propB],
    })
    expect(foreign.status).toBe(400)
  })

  it('otra inmobiliaria: no lo ve, no lo edita ni lo usa en sus propiedades', async () => {
    expect(
      (await B.client.get<{ items: unknown[] }>('/v1/agenda/visit-schedules')).body.data.items,
    ).toEqual([])
    const put = await B.client.call('PUT', `/v1/agenda/visit-schedules/${id}`, {
      json: { name: 'Robada', slots: [] },
    })
    expect(put.status).toBe(404)
    expect((await B.client.call('DELETE', `/v1/agenda/visit-schedules/${id}`)).status).toBe(404)
    const assign = await B.client.call('PUT', `/v1/properties/${propB}/visit-schedule`, {
      json: { visitScheduleId: id },
    })
    expect(assign.status).toBe(400)
    const other = await A.client.call('PUT', `/v1/properties/${propB}/visit-schedule`, {
      json: { visitScheduleId: id },
    })
    expect(other.status).toBe(404)
  })

  it('la base impide colgar un horario de otra inmobiliaria (trigger de coherencia)', async () => {
    await expect(
      t.admin`update public.properties set visit_schedule_id = ${id} where id = ${propB}`,
    ).rejects.toThrow(/no pertenece/)
  })

  it('borrar el horario deja sus propiedades sin horario propio', async () => {
    expect((await agent.call('DELETE', `/v1/agenda/visit-schedules/${id}`)).status).toBe(200)
    const [p] = await t.admin<{ v: string | null }[]>`
      select visit_schedule_id as v from public.properties where id = ${propA}`
    expect(p?.v).toBeNull()
  })
})

describe('fechas especiales', () => {
  const date = addDaysYmd(DAY, 1)

  it('el admin crea y desactiva; el asesor y solo lectura las ven pero no las editan', async () => {
    const put = await A.client.call<SpecialDate>('PUT', `/v1/agenda/special-dates/${date}`, {
      json: { kind: 'open', startTime: '10:00', endTime: '15:00', note: 'Feria' },
    })
    expect(put.status).toBe(200)
    expect(put.body.data).toMatchObject({ date, kind: 'open', startTime: '10:00', isActive: true })
    const off = await A.client.call<SpecialDate>('PUT', `/v1/agenda/special-dates/${date}`, {
      json: { kind: 'closed', isActive: false },
    })
    expect(off.body.data).toMatchObject({ kind: 'closed', startTime: null, isActive: false })
    for (const c of [agent, reader]) {
      const list = await c.get<{ items: SpecialDate[] }>('/v1/agenda/special-dates')
      expect(list.status).toBe(200)
      expect(list.body.data.items.map((i) => i.date)).toContain(date)
    }
    const denied = await agent.call('PUT', `/v1/agenda/special-dates/${date}`, {
      json: { kind: 'closed' },
    })
    expect(denied.status).toBe(403)
    expect((await agent.call('DELETE', `/v1/agenda/special-dates/${date}`)).status).toBe(403)
  })

  it('validación: apertura sin horario y fecha pasada → 400; otra inmobiliaria no la ve', async () => {
    const noHours = await A.client.call('PUT', `/v1/agenda/special-dates/${date}`, {
      json: { kind: 'open' },
    })
    expect(noHours.status).toBe(400)
    const past = await A.client.call('PUT', '/v1/agenda/special-dates/2020-01-01', {
      json: { kind: 'closed' },
    })
    expect(past.status).toBe(400)
    const listB = await B.client.get<{ items: SpecialDate[] }>('/v1/agenda/special-dates')
    expect(listB.body.data.items).toEqual([])
    expect((await B.client.call('DELETE', `/v1/agenda/special-dates/${date}`)).status).toBe(404)
    expect((await A.client.call('DELETE', `/v1/agenda/special-dates/${date}`)).status).toBe(200)
  })
})

describe('bloqueos propios y vista combinada', () => {
  it('el asesor marca y borra sus bloqueos; solo lectura no tiene agenda', async () => {
    const body = {
      startsAt: bogota(DAY, '08:00').toISOString(),
      endsAt: bogota(DAY, '12:00').toISOString(),
      note: 'Médico',
    }
    const res = await agent.post<{ id: string }>('/v1/profile/blocks', body)
    expect(res.status).toBe(201)
    expect((await agent.call('DELETE', `/v1/profile/blocks/${res.body.data.id}`)).status).toBe(200)
    expect((await reader.post('/v1/profile/blocks', body)).status).toBe(403)
  })

  it('la vista combinada: todos los roles la ven; inmueble ajeno = 404', async () => {
    const res = await reader.get<AgendaPreview>(`/v1/agenda/preview?propertyId=${propA}&days=7`)
    expect(res.status).toBe(200)
    const p = agendaPreviewSchema.parse(res.body.data)
    expect(p.days).toHaveLength(7)
    expect(p.layers.property).toMatchObject({ id: propA, schedule: null })
    expect(p.layers.advisors.length).toBeGreaterThanOrEqual(2)
    expect((await A.client.get(`/v1/agenda/preview?propertyId=${propB}`)).status).toBe(404)
  })
})
