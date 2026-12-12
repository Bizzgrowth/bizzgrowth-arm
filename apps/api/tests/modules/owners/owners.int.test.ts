import {
  type AvailabilitySlotRow,
  type OwnerAvailabilitySummary,
  type OwnerDetail,
  type OwnerListItem,
  ownerDetailSchema,
  ownerListItemSchema,
  type Paginated,
  type PropertyDetail,
  paginatedSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client

const phone = () => `310${Math.floor(1_000_000 + Math.random() * 8_999_999)}`

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Owners A ${uniq()}`)
  B = await registerTenant(t.app, `Owners B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('CRUD de propietarios', () => {
  let id: string

  it('crea con teléfonos adicionales normalizados (O-2) y auditoría', async () => {
    const res = await agentA.post<OwnerDetail>('/v1/owners', {
      name: 'María Gómez',
      phone: '300 123 4567',
      email: 'MARIA@correo.test',
      contactPhones: [
        { label: 'Oficina', phone: '(604) 444-5566' },
        { label: 'Hijo', phone: '+1 305 555 0101' },
      ],
      contactPreference: ['whatsapp', 'call', 'whatsapp'],
    })
    expect(res.status).toBe(201)
    const o = ownerDetailSchema.parse(res.body.data)
    expect(o).toMatchObject({
      phone: '+573001234567',
      email: 'maria@correo.test',
      contactPhones: [
        { label: 'Oficina', phone: '+576044445566' },
        { label: 'Hijo', phone: '+13055550101' },
      ],
      contactPreference: ['whatsapp', 'call'],
      requiresVisitApproval: false,
      availability: [],
      properties: [],
    })
    id = o.id
    const [a] = await t.admin`select action from public.audit_log where entity_id = ${id}`
    expect(a?.action).toBe('owner.created')
  })

  it('teléfono inválido o repetido en la lista → 400; teléfono principal repetido → 409', async () => {
    const bad = await agentA.post('/v1/owners', { name: 'X Y', phone: '123' })
    expect(bad.status).toBe(400)
    const dupList = await agentA.post('/v1/owners', {
      name: 'Pedro Pérez',
      phone: phone(),
      contactPhones: [
        { label: 'A', phone: '3001112233' },
        { label: 'B', phone: '+573001112233' },
      ],
    })
    expect(dupList.status).toBe(400)
    const dup = await agentA.post('/v1/owners', { name: 'Otro', phone: '3001234567' })
    expect(dup.status).toBe(409)
    expect(dup.body.error.message).toBe('Ya existe un propietario con este teléfono')
  })

  it('lista con búsqueda (nombre/teléfono), orden y conteo de propiedades', async () => {
    await A.client.post('/v1/owners', { name: 'Zoila Zapata', phone: phone() })
    await A.client.post('/v1/properties', {
      title: 'Casa de María en Envigado',
      propertyType: 'house',
      operationType: 'sale',
      price: 500_000_000,
      city: 'Envigado',
      state: 'Antioquia',
      ownerId: id,
    })
    const list = await agentA.get<Paginated<OwnerListItem>>('/v1/owners?sort=name&order=asc')
    const parsed = paginatedSchema(ownerListItemSchema).parse(list.body.data)
    expect(parsed.total).toBe(2)
    expect(parsed.items.map((o) => o.name)).toEqual(['María Gómez', 'Zoila Zapata'])
    expect(parsed.items[0]?.propertyCount).toBe(1)
    const byPhone = await agentA.get<Paginated<OwnerListItem>>('/v1/owners?search=300 123')
    expect(byPhone.body.data.items.map((o) => o.id)).toEqual([id])
    const paged = await agentA.get<Paginated<OwnerListItem>>('/v1/owners?pageSize=1&page=2')
    expect(paged.body.data).toMatchObject({ total: 2, totalPages: 2, page: 2 })
    expect(paged.body.data.items).toHaveLength(1)
  })

  it('detalle con propiedades; edición parcial', async () => {
    const got = await readerA.get<OwnerDetail>(`/v1/owners/${id}`)
    expect(got.status).toBe(200)
    expect(got.body.data.properties).toHaveLength(1)
    const upd = await agentA.patch<OwnerDetail>(`/v1/owners/${id}`, {
      name: 'María Gómez Ruiz',
      contactPhones: [],
      email: '',
    })
    expect(upd.status).toBe(200)
    expect(upd.body.data).toMatchObject({
      name: 'María Gómez Ruiz',
      contactPhones: [],
      email: null,
    })
    expect((await agentA.patch(`/v1/owners/${id}`, {})).status).toBe(400)
  })

  it('read_only no escribe (403)', async () => {
    expect((await readerA.post('/v1/owners', { name: 'Nuevo', phone: phone() })).status).toBe(403)
    expect((await readerA.patch(`/v1/owners/${id}`, { name: 'Hack' })).status).toBe(403)
    expect((await readerA.del(`/v1/owners/${id}`)).status).toBe(403)
  })

  it('borrar deja sus propiedades sin propietario', async () => {
    const o = await agentA.post<OwnerDetail>('/v1/owners', { name: 'Para borrar', phone: phone() })
    const p = await agentA.post<PropertyDetail>('/v1/properties', {
      title: 'Lote del propietario a borrar',
      propertyType: 'land',
      operationType: 'sale',
      price: 90_000_000,
      city: 'Rionegro',
      state: 'Antioquia',
      ownerId: o.body.data.id,
    })
    const del = await agentA.del(`/v1/owners/${o.body.data.id}`)
    expect(del.body.data).toEqual({ id: o.body.data.id, deleted: true })
    const prop = await agentA.get<PropertyDetail>(`/v1/properties/${p.body.data.id}`)
    expect(prop.body.data.ownerId).toBeNull()
    expect((await agentA.get(`/v1/owners/${o.body.data.id}`)).status).toBe(404)
  })
})

describe('disponibilidad (reemplazo atómico)', () => {
  let id: string
  let propertyId: string

  beforeAll(async () => {
    const o = await A.client.post<OwnerDetail>('/v1/owners', { name: 'Disponible', phone: phone() })
    id = o.body.data.id
    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      title: 'Apartamento con dueño exigente',
      propertyType: 'apartment',
      operationType: 'rent',
      price: 2_500_000,
      city: 'Medellín',
      state: 'Antioquia',
      ownerId: id,
    })
    propertyId = p.body.data.id
  })

  it('PUT reemplaza, ordena y activa la aprobación si hay franjas', async () => {
    const res = await agentA.call<{ slots: AvailabilitySlotRow[]; requiresVisitApproval: boolean }>(
      'PUT',
      `/v1/owners/${id}/availability`,
      {
        json: {
          slots: [
            { dayOfWeek: 3, startTime: '14:00', endTime: '18:00' },
            { dayOfWeek: 1, startTime: '08:00', endTime: '12:00' },
            { dayOfWeek: 1, startTime: '13:00', endTime: '15:30' },
          ],
        },
      },
    )
    expect(res.status).toBe(200)
    expect(res.body.data.requiresVisitApproval).toBe(true)
    expect(res.body.data.slots.map((s) => [s.dayOfWeek, s.startTime, s.endTime])).toEqual([
      [1, '08:00', '12:00'],
      [1, '13:00', '15:30'],
      [3, '14:00', '18:00'],
    ])
    const summary = await readerA.get<OwnerAvailabilitySummary>(
      `/v1/properties/${propertyId}/owner-availability`,
    )
    expect(summary.body.data).toEqual({
      requiresApproval: true,
      ownerName: 'Disponible',
      slots: [
        { day: 'Lunes', dayOfWeek: 1, start: '08:00', end: '12:00' },
        { day: 'Lunes', dayOfWeek: 1, start: '13:00', end: '15:30' },
        { day: 'Miércoles', dayOfWeek: 3, start: '14:00', end: '18:00' },
      ],
    })
  })

  it('validación: día fuera de rango, fin antes de inicio y cruces → 400 sin tocar lo guardado', async () => {
    for (const slots of [
      [{ dayOfWeek: 7, startTime: '08:00', endTime: '09:00' }],
      [{ dayOfWeek: 2, startTime: '10:00', endTime: '09:00' }],
      [
        { dayOfWeek: 2, startTime: '08:00', endTime: '10:00' },
        { dayOfWeek: 2, startTime: '09:30', endTime: '11:00' },
      ],
    ]) {
      const res = await agentA.call('PUT', `/v1/owners/${id}/availability`, { json: { slots } })
      expect(res.status).toBe(400)
    }
    const cur = await agentA.get<{ slots: AvailabilitySlotRow[] }>(`/v1/owners/${id}/availability`)
    expect(cur.body.data.slots).toHaveLength(3)
  })

  it('si la BD rechaza una franja, la transacción revierte todo (atómico)', async () => {
    // Fuerza un fallo en mitad del reemplazo: un CHECK temporal que rechaza el sábado.
    await t.su`alter table public.owner_availability add constraint tmp_no_saturday check (day_of_week <> 6) not valid`
    try {
      const res = await agentA.call('PUT', `/v1/owners/${id}/availability`, {
        json: { slots: [{ dayOfWeek: 6, startTime: '08:00', endTime: '09:00' }] },
      })
      expect(res.status).toBe(400)
    } finally {
      await t.su`alter table public.owner_availability drop constraint tmp_no_saturday`
    }
    const cur = await agentA.get<{ slots: AvailabilitySlotRow[]; requiresVisitApproval: boolean }>(
      `/v1/owners/${id}/availability`,
    )
    expect(cur.body.data.slots).toHaveLength(3)
    expect(cur.body.data.requiresVisitApproval).toBe(true)
  })

  it('lista vacía → sin restricción; requiresVisitApproval explícito se respeta', async () => {
    const empty = await agentA.call<{ requiresVisitApproval: boolean; slots: unknown[] }>(
      'PUT',
      `/v1/owners/${id}/availability`,
      { json: { slots: [] } },
    )
    expect(empty.body.data).toEqual({ slots: [], requiresVisitApproval: false })
    const explicit = await agentA.call<{ requiresVisitApproval: boolean }>(
      'PUT',
      `/v1/owners/${id}/availability`,
      { json: { slots: [], requiresVisitApproval: true } },
    )
    expect(explicit.body.data.requiresVisitApproval).toBe(true)
    expect(
      (await readerA.call('PUT', `/v1/owners/${id}/availability`, { json: { slots: [] } })).status,
    ).toBe(403)
  })
})

describe('aislamiento entre tenants', () => {
  it('B no ve, no edita, no borra ni cambia la disponibilidad de A → 404', async () => {
    const o = await A.client.post<OwnerDetail>('/v1/owners', { name: 'Privado A', phone: phone() })
    const id = o.body.data.id
    expect((await B.client.get(`/v1/owners/${id}`)).status).toBe(404)
    expect((await B.client.patch(`/v1/owners/${id}`, { name: 'Hack de B' })).status).toBe(404)
    expect((await B.client.get(`/v1/owners/${id}/availability`)).status).toBe(404)
    expect(
      (await B.client.call('PUT', `/v1/owners/${id}/availability`, { json: { slots: [] } })).status,
    ).toBe(404)
    expect((await B.client.del(`/v1/owners/${id}`)).status).toBe(404)
    const list = await B.client.get<Paginated<OwnerListItem>>('/v1/owners?pageSize=100')
    expect(list.body.data.items.some((x) => x.id === id)).toBe(false)
    // Mismo teléfono en otro tenant sí se permite.
    const same = await B.client.post('/v1/owners', {
      name: 'Mismo teléfono',
      phone: o.body.data.phone,
    })
    expect(same.status).toBe(201)
  })
})
