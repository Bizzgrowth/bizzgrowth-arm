import {
  type AuditLogEntry,
  auditLogEntrySchema,
  type Paginated,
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

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Bitácora A ${uniq()}`)
  B = await registerTenant(t.app, `Bitácora B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent', 'Agente Bitácora')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
  await agentA.post('/v1/owners', { name: 'Dueño Uno', phone: '3005550001' })
  await agentA.post('/v1/owners', { name: 'Dueño Dos', phone: '3005550002' })
  await agentA.post('/v1/excluded-contacts', { phone: '3005550003' })
  await B.client.post('/v1/owners', { name: 'Dueño de B', phone: '3005550004' })
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('GET /v1/audit-log', () => {
  it('admin ve solo su tenant, más recientes primero, con actor', async () => {
    const res = await A.client.get<Paginated<AuditLogEntry>>('/v1/audit-log?pageSize=100')
    expect(res.status).toBe(200)
    const page = paginatedSchema(auditLogEntrySchema).parse(res.body.data)
    const actions = page.items.map((e) => e.action)
    expect(actions[0]).toBe('excluded_contact.created')
    expect(actions).toEqual(expect.arrayContaining(['owner.created', 'user.invited']))
    expect(page.items.some((e) => e.diff && JSON.stringify(e.diff).includes('Dueño de B'))).toBe(
      false,
    )
    expect(page.items[0]?.actor).toMatchObject({ fullName: 'Agente Bitácora' })
  })

  it('filtros: entidad, acción exacta y por prefijo, fechas; paginación', async () => {
    const owners = await A.client.get<Paginated<AuditLogEntry>>('/v1/audit-log?entity=owner')
    expect(owners.body.data.total).toBe(2)
    const exact = await A.client.get<Paginated<AuditLogEntry>>(
      '/v1/audit-log?action=excluded_contact.created',
    )
    expect(exact.body.data.total).toBe(1)
    const prefix = await A.client.get<Paginated<AuditLogEntry>>('/v1/audit-log?action=owner.')
    expect(prefix.body.data.total).toBe(2)
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const none = await A.client.get<Paginated<AuditLogEntry>>(
      `/v1/audit-log?from=${encodeURIComponent(future)}`,
    )
    expect(none.body.data.total).toBe(0)
    const paged = await A.client.get<Paginated<AuditLogEntry>>(
      '/v1/audit-log?entity=owner&pageSize=1&page=2',
    )
    expect(paged.body.data.items).toHaveLength(1)
    expect(paged.body.data.items[0]?.diff).toMatchObject({ name: 'Dueño Uno' })
    const bad = await A.client.get(
      `/v1/audit-log?from=${encodeURIComponent(future)}&to=${encodeURIComponent(new Date().toISOString())}`,
    )
    expect(bad.status).toBe(400)
  })

  it('agente y read_only → 404 genérico (la auditoría no existe para ellos)', async () => {
    expect((await agentA.get('/v1/audit-log')).status).toBe(404)
    expect((await readerA.get('/v1/audit-log')).status).toBe(404)
  })
})
