import {
  type ExcludedContact,
  excludedContactSchema,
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
let agentA: Awaited<ReturnType<typeof addMember>>
let readerA: Client

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Excluidos A ${uniq()}`)
  B = await registerTenant(t.app, `Excluidos B ${uniq()}`)
  agentA = await addMember(t, A.client, 'agent')
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('contactos excluidos', () => {
  let id: string

  it('el agente excluye un número (normalizado, con autor) y se audita', async () => {
    const res = await agentA.client.post<ExcludedContact>('/v1/excluded-contacts', {
      phone: '300 999 8877',
      name: 'Proveedor',
      reason: 'No es cliente',
    })
    expect(res.status).toBe(201)
    expect(excludedContactSchema.parse(res.body.data)).toMatchObject({
      phone: '+573009998877',
      name: 'Proveedor',
      createdBy: agentA.id,
    })
    id = res.body.data.id
    const [a] = await t.admin`select action from public.audit_log where entity_id = ${id}`
    expect(a?.action).toBe('excluded_contact.created')
  })

  it('repetido (otro formato) → 409; inválido → 400; read_only → 404', async () => {
    const dup = await A.client.post('/v1/excluded-contacts', { phone: '+57 300-999-8877' })
    expect(dup.status).toBe(409)
    expect(dup.body.error.message).toBe('Ese contacto ya está excluido')
    expect((await A.client.post('/v1/excluded-contacts', { phone: 'hola' })).status).toBe(400)
    // Para read_only el módulo no existe (matriz de permisos): 404 genérico.
    expect((await readerA.post('/v1/excluded-contacts', { phone: '3001231234' })).status).toBe(404)
    expect((await readerA.del(`/v1/excluded-contacts/${id}`)).status).toBe(404)
    expect((await readerA.get('/v1/excluded-contacts')).status).toBe(404)
  })

  it('lista paginada con búsqueda por nombre y dígitos', async () => {
    await A.client.post('/v1/excluded-contacts', { phone: '3110000001', name: 'Spam' })
    const all = await A.client.get<Paginated<ExcludedContact>>('/v1/excluded-contacts')
    const parsed = paginatedSchema(excludedContactSchema).parse(all.body.data)
    expect(parsed.total).toBe(2)
    expect(parsed.items[0]?.name).toBe('Spam')
    const search = await A.client.get<Paginated<ExcludedContact>>(
      '/v1/excluded-contacts?search=999 88',
    )
    expect(search.body.data.items.map((c) => c.id)).toEqual([id])
    const page = await A.client.get<Paginated<ExcludedContact>>(
      '/v1/excluded-contacts?pageSize=1&page=2',
    )
    expect(page.body.data).toMatchObject({ total: 2, totalPages: 2 })
  })

  it('aislamiento: B no ve ni borra; puede excluir el mismo número', async () => {
    expect((await B.client.del(`/v1/excluded-contacts/${id}`)).status).toBe(404)
    const list = await B.client.get<Paginated<ExcludedContact>>('/v1/excluded-contacts')
    expect(list.body.data.total).toBe(0)
    expect((await B.client.post('/v1/excluded-contacts', { phone: '3009998877' })).status).toBe(201)
  })

  it('reincluir (borrar) → Deleted; de nuevo → 404', async () => {
    const del = await agentA.client.del(`/v1/excluded-contacts/${id}`)
    expect(del.body.data).toEqual({ id, deleted: true })
    expect((await agentA.client.del(`/v1/excluded-contacts/${id}`)).status).toBe(404)
  })
})
