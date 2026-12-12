import {
  type ApiKeyCreated,
  type ApiWhoami,
  apiWhoamiSchema,
  type LeadDetail,
  leadDetailSchema,
  type Paginated,
  type PropertyListItem,
  PUBLIC_API_OPERATIONS,
  paginatedSchema,
  propertyListItemSchema,
  WEBHOOK_EVENT_TYPES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenant } from '../../../src/db/tenant'
import {
  type ApiResponse,
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * API pública con API keys REALES contra la app completa y PostgreSQL (RLS activa):
 * scopes, rutas permitidas, aislamiento entre tenants (API + RLS), auditoría, revocación,
 * vencimiento, rotación, usuario respaldo desactivado y límite por clave.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>

class KeyClient {
  constructor(
    private readonly app: IntApp['app'],
    public key: string,
  ) {}
  async call<T = unknown>(method: string, url: string, json?: unknown): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.key}` }
    if (json !== undefined) headers['Content-Type'] = 'application/json'
    const res = await this.app.request(url, {
      method,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
    })
    const text = await res.text()
    return {
      status: res.status,
      headers: res.headers,
      body: text ? JSON.parse(text) : null,
    } as ApiResponse<T>
  }
  get = <T = unknown>(url: string) => this.call<T>('GET', url)
  post = <T = unknown>(url: string, json: unknown = {}) => this.call<T>('POST', url, json)
  patch = <T = unknown>(url: string, json: unknown) => this.call<T>('PATCH', url, json)
  del = <T = unknown>(url: string) => this.call<T>('DELETE', url)
}

async function createKey(admin: Client, body: Record<string, unknown>): Promise<ApiKeyCreated> {
  const res = await admin.post<ApiKeyCreated>('/v1/api-keys', body)
  if (res.status !== 201) throw new Error(`no se creó la clave: ${JSON.stringify(res.body)}`)
  return res.body.data
}

const propertyBody = (title: string) => ({
  title,
  propertyType: 'apartment',
  operationType: 'sale',
  price: 350_000_000,
  city: 'Medellín',
  state: 'Antioquia',
  bedrooms: 2,
  bathrooms: 2,
})

let writeKey: KeyClient
let readKey: KeyClient
let keyB: KeyClient
let writeKeyId: string
let propA: string
let propB: string
let leadB: string

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `API pública A ${uniq()}`)
  B = await registerTenant(t.app, `API pública B ${uniq()}`)
  const w = await createKey(A.client, { name: 'CRM', scopes: ['read', 'write'] })
  writeKeyId = w.id
  writeKey = new KeyClient(t.app, w.key)
  readKey = new KeyClient(t.app, (await createKey(A.client, { name: 'Web', scopes: ['read'] })).key)
  keyB = new KeyClient(t.app, (await createKey(B.client, { name: 'B', scopes: ['*'] })).key)
  propA = (await A.client.post<{ id: string }>('/v1/properties', propertyBody('Apto de A uno')))
    .body.data.id
  propB = (await B.client.post<{ id: string }>('/v1/properties', propertyBody('Apto de B uno')))
    .body.data.id
  leadB = (
    await B.client.post<{ id: string }>('/v1/leads', {
      dataAuthorization: true,
      phone: '+573001112233',
    })
  ).body.data.id
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('documentación OpenAPI', () => {
  it('GET /v1/openapi.json es público y documenta cada operación del registro', async () => {
    const res = await t.app.request('/v1/openapi.json')
    expect(res.status).toBe(200)
    const doc = (await res.json()) as {
      openapi: string
      paths: Record<string, Record<string, { operationId: string; responses: object }>>
      components: { securitySchemes: Record<string, { scheme: string }> }
    }
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.components.securitySchemes.apiKey?.scheme).toBe('bearer')
    for (const op of PUBLIC_API_OPERATIONS) {
      const entry = doc.paths[op.path]?.[op.method.toLowerCase()]
      expect(entry?.operationId, `${op.method} ${op.path}`).toBe(op.id)
      expect(Object.keys(entry?.responses ?? {})).toContain(String(op.status ?? 200))
    }
    // Webhooks salientes (OpenAPI 3.1 `webhooks`): un evento por tipo suscribible + la prueba.
    const hooks = (doc as unknown as { webhooks: Record<string, { post: { tags: string[] } }> })
      .webhooks
    for (const type of [...WEBHOOK_EVENT_TYPES, 'webhook.test']) {
      expect(hooks[type]?.post.tags, type).toEqual(['Webhooks'])
    }
    // Ninguna ruta administrativa se documenta (tampoco la gestión de webhooks).
    expect(
      Object.keys(doc.paths).some((p) =>
        /api-keys|users|billing|integrations|webhook-endpoints/.test(p),
      ),
    ).toBe(false)
  })
})

describe('autenticación con API key', () => {
  it('whoami: tenant, rol derivado de los scopes y datos de la clave', async () => {
    const w = await writeKey.get<ApiWhoami>('/v1/whoami')
    expect(w.status).toBe(200)
    expect(apiWhoamiSchema.parse(w.body.data)).toMatchObject({
      via: 'api_key',
      role: 'agent',
      tenant: { id: A.tenantId },
      apiKey: { name: 'CRM', scopes: ['read', 'write'], rateLimitPerMinute: 60 },
    })
    expect((await readKey.get<ApiWhoami>('/v1/whoami')).body.data.role).toBe('read_only')
    // Con sesión también responde (via session, sin clave).
    const s = await A.client.get<ApiWhoami>('/v1/whoami')
    expect(s.body.data).toMatchObject({ via: 'session', role: 'admin', apiKey: null })
  })

  it('credenciales inválidas → 401 (formato, inexistente, Bearer ajeno)', async () => {
    expect((await new KeyClient(t.app, 'imb_123').get('/v1/whoami')).status).toBe(401)
    expect((await new KeyClient(t.app, `imb_${'a'.repeat(64)}`).get('/v1/whoami')).status).toBe(401)
    const other = await new KeyClient(t.app, 'eyJhbGciOi.jwt.ajeno').get('/v1/whoami')
    expect(other.status).toBe(401)
    expect(other.body.error.code).toBe('UNAUTHORIZED')
  })

  it('lectura con clave read: lista paginada válida y solo de su tenant', async () => {
    const res = await readKey.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=50')
    expect(res.status).toBe(200)
    const page = paginatedSchema(propertyListItemSchema).parse(res.body.data)
    expect(page.items.map((p) => p.id)).toContain(propA)
    expect(page.items.map((p) => p.id)).not.toContain(propB)
    expect(res.headers.get('ratelimit-limit')).toBeNull() // rate limit apagado en esta app
  })

  it('scope read no escribe (403) y write sí; la auditoría registra la clave', async () => {
    const denied = await readKey.post('/v1/leads', {
      dataAuthorization: true,
      phone: '+573005550001',
    })
    expect(denied.status).toBe(403)
    const created = await writeKey.post<LeadDetail>('/v1/leads', {
      dataAuthorization: true,
      phone: '+573005550002',
      name: 'Lead desde CRM',
      source: 'web',
    })
    expect(created.status).toBe(201)
    const lead = leadDetailSchema.parse(created.body.data)
    // la declaración de autorización queda como evidencia con el canal `api` y la clave.
    const [consent] = await t.admin<{ channel: string; api_key_id: string; purpose: string }[]>`
      select channel, api_key_id, purpose from public.consent_records
      where subject_type = 'lead' and subject_id = ${lead.id}`
    expect(consent).toEqual({ channel: 'api', api_key_id: writeKeyId, purpose: 'manual_entry' })
    const moved = await writeKey.patch<LeadDetail>(`/v1/leads/${lead.id}/status`, {
      status: 'contacted',
    })
    expect(moved.status).toBe(200)
    expect(moved.body.data.status).toBe('contacted')
    const [row] = await t.admin`select actor_type, actor_user_id, diff from public.audit_log
      where entity_id = ${lead.id} and action like 'lead.created%'`
    expect(row?.actor_type).toBe('api_key')
    expect(row?.actor_user_id).toBe(A.userId)
    expect(row?.diff).toMatchObject({ viaApiKey: { id: writeKeyId, name: 'CRM' } })
  })

  it('cuerpos estrictos: un campo no declarado (también anidado) → 400 "Campo no reconocido"', async () => {
    const extra = await writeKey.post('/v1/leads', {
      dataAuthorization: true,
      phone: '+573005550003',
      campoInventado: 'x',
    })
    expect(extra.status).toBe(400)
    expect(extra.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Campo no reconocido: campoInventado',
    })
    expect(extra.body.error.details).toEqual([
      expect.objectContaining({ code: 'unrecognized_keys', path: [] }),
    ])
    const nested = await writeKey.post('/v1/leads', {
      dataAuthorization: true,
      phone: '+573005550004',
      preferences: { colorFavorito: 'azul' },
    })
    expect(nested.status).toBe(400)
    expect((nested.body.error.details as { path: string[] }[])[0]).toMatchObject({
      path: ['preferences'],
    })
    // Nada se creó con esos teléfonos; el mismo cuerpo sin el campo extra sí entra.
    const ok = await writeKey.post('/v1/leads', { dataAuthorization: true, phone: '+573005550003' })
    expect(ok.status).toBe(201)
    // Los demás errores siguen siendo los de la ruta (mismo mensaje que el panel).
    const invalid = await writeKey.patch(`/v1/properties/${propA}`, { price: -1 })
    expect(invalid.status).toBe(400)
    expect(invalid.body.error.message).toBe('Datos inválidos')
  })

  it('operaciones fuera del registro → 404 genérico (como si no existieran) aunque la clave sea válida', async () => {
    for (const [method, url] of [
      ['GET', '/v1/api-keys'],
      ['GET', '/v1/users'],
      ['GET', '/v1/integrations'],
      ['GET', '/v1/dashboard/stats'],
      ['DELETE', `/v1/properties/${propA}`],
      ['POST', `/v1/properties/${propA}/duplicate`],
      ['GET', '/auth/me'],
    ] as const) {
      const res = await writeKey.call(method, url)
      expect(res.status, `${method} ${url}`).toBe(404)
      expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'Recurso no encontrado' })
    }
  })

  it('aislamiento: la clave de A nunca ve ni modifica datos de B (404 por RLS)', async () => {
    expect((await writeKey.get(`/v1/properties/${propB}`)).status).toBe(404)
    expect((await writeKey.patch(`/v1/properties/${propB}`, { price: 1 })).status).toBe(404)
    expect((await writeKey.get(`/v1/leads/${leadB}`)).status).toBe(404)
    expect((await writeKey.patch(`/v1/leads/${leadB}`, { name: 'x' })).status).toBe(404)
    expect((await keyB.get(`/v1/properties/${propA}`)).status).toBe(404)
    // Los repositorios no filtran por tenant: el 404 lo produce RLS. Verificación directa en la
    // BD con el MISMO contexto que arma el middleware para la clave de A (rol agent).
    const seen = await withTenant(
      t.deps.dbs.app,
      { tenantId: A.tenantId, userId: A.userId, role: 'agent' },
      (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from public.leads where id = ${leadB}`,
        ),
    )
    expect(seen[0]?.n).toBe(0)
  })
})

describe('ciclo de vida de la clave', () => {
  it('actualizar scopes: pasar a solo lectura bloquea escrituras al instante', async () => {
    const k = await createKey(A.client, { name: 'Temporal', scopes: ['write'] })
    const kc = new KeyClient(t.app, k.key)
    expect(
      (await kc.post('/v1/owners', { name: 'Propietario API', phone: '+573006660001' })).status,
    ).toBe(201)
    const upd = await A.client.patch(`/v1/api-keys/${k.id}`, {
      scopes: ['read'],
      rateLimitPerMinute: 30,
      name: 'Temporal lectura',
    })
    expect(upd.status).toBe(200)
    expect(upd.body.data).toMatchObject({ scopes: ['read'], rateLimitPerMinute: 30 })
    expect((await kc.post('/v1/owners', { name: 'Otro', phone: '+573006660002' })).status).toBe(403)
    expect((await A.client.patch(`/v1/api-keys/${k.id}`, {})).status).toBe(400)
  })

  it('rotar: el secreto anterior deja de servir y el nuevo funciona; se audita', async () => {
    const k = await createKey(A.client, { name: 'Rotable', scopes: ['read'] })
    const before = new KeyClient(t.app, k.key)
    expect((await before.get('/v1/whoami')).status).toBe(200)
    const rot = await A.client.post<ApiKeyCreated>(`/v1/api-keys/${k.id}/rotate`)
    expect(rot.status).toBe(200)
    expect(rot.headers.get('cache-control')).toBe('no-store')
    expect(rot.body.data.id).toBe(k.id)
    expect(rot.body.data.key).not.toBe(k.key)
    expect((await before.get('/v1/whoami')).status).toBe(401)
    expect((await new KeyClient(t.app, rot.body.data.key).get('/v1/whoami')).status).toBe(200)
    const [a] = await t.admin`select diff from public.audit_log
      where entity_id = ${k.id} and action = 'api_key.rotated'`
    expect(a?.diff).toMatchObject({ previousPrefix: k.keyPrefix, prefix: rot.body.data.keyPrefix })
    // B no rota claves de A.
    expect((await B.client.post(`/v1/api-keys/${k.id}/rotate`)).status).toBe(404)
  })

  it('revocada o vencida → 401; no se puede rotar/editar una revocada (409)', async () => {
    const k = await createKey(A.client, { name: 'Revocable', scopes: ['read'] })
    const kc = new KeyClient(t.app, k.key)
    await A.client.post(`/v1/api-keys/${k.id}/revoke`)
    expect((await kc.get('/v1/whoami')).status).toBe(401)
    expect((await A.client.post(`/v1/api-keys/${k.id}/rotate`)).status).toBe(409)
    expect((await A.client.patch(`/v1/api-keys/${k.id}`, { name: 'x' })).status).toBe(409)

    const e = await createKey(A.client, { name: 'Vence', scopes: ['read'] })
    await t.admin`update public.api_keys set expires_at = now() - interval '1 minute'
      where id = ${e.id}`
    expect((await new KeyClient(t.app, e.key).get('/v1/whoami')).status).toBe(401)
  })

  it('el último uso se registra', async () => {
    const k = await createKey(A.client, { name: 'Uso', scopes: ['read'] })
    await new KeyClient(t.app, k.key).get('/v1/whoami')
    await new Promise((r) => setTimeout(r, 150))
    const [row] = await t.admin`select last_used_at from public.api_keys where id = ${k.id}`
    expect(row?.last_used_at).toBeInstanceOf(Date)
  })

  it('si quien la creó se desactiva, la clave deja de funcionar', async () => {
    const other = await addMember(t, A.client, 'admin', 'Admin secundario')
    const k = await createKey(other.client, { name: 'De otro admin', scopes: ['read'] })
    const kc = new KeyClient(t.app, k.key)
    expect((await kc.get('/v1/whoami')).status).toBe(200)
    expect((await A.client.post(`/v1/users/${other.id}/deactivate`)).status).toBe(200)
    const res = await kc.get('/v1/whoami')
    // 401 genérico: no revela si la clave es inválida, está revocada o quedó huérfana.
    expect(res.status).toBe(401)
    expect(res.body.error).toEqual({
      code: 'UNAUTHORIZED',
      message: 'Debes iniciar sesión o usar una credencial válida',
    })
  })
})

describe('límite por clave', () => {
  it('rateLimitPerMinute se aplica por clave (429 + Retry-After + cabeceras)', async () => {
    const limited = await buildIntApp({ RATE_LIMIT_ENABLED: 'true' })
    try {
      const k = await createKey(A.client, {
        name: 'Limitada',
        scopes: ['read'],
        rateLimitPerMinute: 2,
      })
      const kc = new KeyClient(limited.app, k.key)
      const first = await kc.get('/v1/whoami')
      expect(first.status).toBe(200)
      expect(first.headers.get('ratelimit-limit')).not.toBeNull()
      expect((await kc.get('/v1/whoami')).status).toBe(200)
      const third = await kc.get('/v1/whoami')
      expect(third.status).toBe(429)
      expect(third.body.error.code).toBe('RATE_LIMITED')
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0)
      // Otra clave del mismo tenant no se ve afectada.
      expect((await new KeyClient(limited.app, readKey.key).get('/v1/whoami')).status).toBe(200)
    } finally {
      await limited.close()
    }
  })
})
