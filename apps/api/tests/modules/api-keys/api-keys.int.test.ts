import { createHash } from 'node:crypto'
import {
  API_KEY_RE,
  type ApiKey,
  type ApiKeyCreated,
  apiKeyCreatedSchema,
  apiKeySchema,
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
  A = await registerTenant(t.app, `Claves A ${uniq()}`)
  B = await registerTenant(t.app, `Claves B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('API keys', () => {
  let created: ApiKeyCreated

  it('crea: la clave completa se muestra UNA vez; se guarda SHA-256 + prefijo de 8', async () => {
    const res = await A.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'Integración CRM',
      scopes: ['read'],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    created = apiKeyCreatedSchema.parse(res.body.data)
    expect(created.key).toMatch(API_KEY_RE)
    expect(created.keyPrefix).toBe(created.key.slice(4, 12))
    expect(created).toMatchObject({ name: 'Integración CRM', scopes: ['read'], isActive: true })
    const [row] = await t.admin`select key_hash, key_prefix from public.api_keys
      where id = ${created.id}`
    expect(row?.key_hash).toBe(createHash('sha256').update(created.key).digest('hex'))
    expect(row?.key_prefix).toBe(created.keyPrefix)
    // La clave en claro no queda en la BD ni en la auditoría.
    const [leak] = await t.admin`select count(*)::int as n from public.audit_log
      where diff::text like ${`%${created.key.slice(4)}%`}`
    expect(leak?.n).toBe(0)
    const list = await A.client.get<{ items: ApiKey[] }>('/v1/api-keys')
    expect(list.body.data.items).toHaveLength(1)
    const item = apiKeySchema.strict().parse(list.body.data.items[0])
    expect(item).not.toHaveProperty('key')
  })

  it('validación: nombre vacío, scope inválido, vencimiento pasado → 400', async () => {
    expect((await A.client.post('/v1/api-keys', { name: '' })).status).toBe(400)
    expect((await A.client.post('/v1/api-keys', { name: 'x', scopes: ['root'] })).status).toBe(400)
    const past = await A.client.post('/v1/api-keys', {
      name: 'Vieja',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    })
    expect(past.status).toBe(400)
  })

  it('solo admin: para agente y read_only el módulo no existe (404 genérico en todo)', async () => {
    for (const c of [agentA, readerA]) {
      for (const res of [
        await c.get('/v1/api-keys'),
        await c.post('/v1/api-keys', { name: 'x' }),
        await c.post(`/v1/api-keys/${created.id}/revoke`),
        await c.del(`/v1/api-keys/${created.id}`),
      ]) {
        expect(res.status).toBe(404)
        expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'Recurso no encontrado' })
      }
    }
  })

  it('aislamiento: B no ve, no revoca ni borra las claves de A', async () => {
    expect((await B.client.get<{ items: ApiKey[] }>('/v1/api-keys')).body.data.items).toEqual([])
    expect((await B.client.post(`/v1/api-keys/${created.id}/revoke`)).status).toBe(404)
    expect((await B.client.del(`/v1/api-keys/${created.id}`)).status).toBe(404)
  })

  it('SEC-21: si a su creador le quitan el rol de admin, la clave deja de servir (mismo 401)', async () => {
    const second = await addMember(t, A.client, 'admin', 'Segunda Admin')
    const made = await second.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: 'Clave de la segunda admin',
      scopes: ['write'],
    })
    expect(made.status).toBe(201)
    const use = () =>
      t.app.request('/v1/properties', {
        headers: { Authorization: `Bearer ${made.body.data.key}` },
      })
    expect((await use()).status).toBe(200)
    // Antes de SEC-21 seguía respondiendo 200 (con rol agent) aunque su creadora fuera read_only.
    expect((await A.client.patch(`/v1/users/${second.id}`, { role: 'read_only' })).status).toBe(200)
    const demoted = await use()
    expect(demoted.status).toBe(401)
    const invented = await t.app.request('/v1/properties', {
      headers: { Authorization: `Bearer imb_${'e5'.repeat(32)}` },
    })
    expect(await demoted.json()).toEqual(await invented.json())
    // Si vuelve a ser admin, la clave vuelve a valer (no se revocó: solo se revisa al usarla).
    expect((await A.client.patch(`/v1/users/${second.id}`, { role: 'admin' })).status).toBe(200)
    expect((await use()).status).toBe(200)
  })

  it('revocar (idempotente) y borrar', async () => {
    const rev = await A.client.post<ApiKey>(`/v1/api-keys/${created.id}/revoke`)
    expect(rev.body.data.isActive).toBe(false)
    expect((await A.client.post<ApiKey>(`/v1/api-keys/${created.id}/revoke`)).status).toBe(200)
    const [audit] = await t.admin`select diff from public.audit_log
      where entity_id = ${created.id} and action = 'api_key.revoked'`
    expect(audit?.diff).toEqual({ name: 'Integración CRM', prefix: created.keyPrefix })
    const del = await A.client.del(`/v1/api-keys/${created.id}`)
    expect(del.body.data).toEqual({ id: created.id, deleted: true })
    expect((await A.client.del(`/v1/api-keys/${created.id}`)).status).toBe(404)
  })
})
