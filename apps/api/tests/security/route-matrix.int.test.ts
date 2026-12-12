import { randomUUID } from 'node:crypto'
import {
  type ApiKeyCreated,
  decideAccess,
  externalRouteGroup,
  publicApiOperationForRoute,
  routePermission,
  type UserRole,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  GENERIC_FORBIDDEN,
  GENERIC_NOT_FOUND,
  GENERIC_UNAUTHORIZED,
} from '../../src/middleware/error-handler'
import { addMember } from '../modules/users/team.test-helper'
import { seed } from '../support/db/helpers'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
} from '../support/int-app'

/*
 * TEST EXHAUSTIVO ruta × actor, GENERADO desde el registro real de rutas de la app
 * (`app.routes`) y la matriz de packages/contracts (route-policies + permissions + public-api):
 * no hay lista fija, así que una ruta nueva entra sola (y si no declara permiso, la app ni
 * siquiera se construye).
 *
 * Actores: admin, agent, read_only (sesión), API key read y write, sin sesión, y otro tenant.
 * Para cada ruta de /v1 y cada actor se comprueba el código y la forma del cuerpo:
 *   sin sesión          → 401 con el cuerpo genérico
 *   recurso oculto      → 404 con el cuerpo genérico (idéntico al de una ruta inexistente)
 *   acción no permitida → 403 con el cuerpo genérico
 *   permitido           → nunca 401/403; un 404 siempre con el cuerpo genérico; nunca 5xx
 *                         salvo 503 (integración no configurada)
 * Otro tenant: para cada ruta con ids, la respuesta con el id de OTRO tenant es idéntica
 * (código y cuerpo) a la de un id inexistente.
 * Se ejecuta sobre inmobiliarias NUEVAS (registradas aquí) para que las escrituras permitidas
 * no alteren el seed que usan otras pruebas.
 */

type Actor = 'admin' | 'agent' | 'read_only' | 'api_key_read' | 'api_key_write' | 'anonymous'
type Expectation = 'unauthorized' | 'hidden' | 'forbidden' | 'allowed'

interface Endpoint {
  method: string
  pattern: string
}

interface Result {
  status: number
  body: unknown
  headers: Headers
}

let t: IntApp
const clients: Partial<Record<Actor, Client>> = {}
const keys: { read?: string; write?: string } = {}
let otherTenant: Client
let endpoints: Endpoint[] = []

/** Valores concretos de parámetros que no son ids. */
const PARAM_VALUES: Record<string, string> = {
  kind: 'wasi',
  type: 'follow_up',
  uploadId: 'a'.repeat(32),
}

function concretePath(pattern: string, ids: Record<string, string> = {}) {
  return pattern.replace(
    /:(\w+)/g,
    (_, name: string) => ids[name] ?? PARAM_VALUES[name] ?? randomUUID(),
  )
}

function expectationFor(actor: Actor, e: Endpoint): Expectation {
  if (actor === 'anonymous') return 'unauthorized'
  const permission = routePermission(e.method, e.pattern)
  if (!permission) throw new Error(`ruta sin permiso: ${e.method} ${e.pattern}`)
  let role: UserRole
  if (actor === 'api_key_read' || actor === 'api_key_write') {
    const op = publicApiOperationForRoute(e.method, e.pattern)
    if (!op) return 'hidden'
    if (actor === 'api_key_read' && op.scope === 'write') return 'forbidden'
    role = actor === 'api_key_read' ? 'read_only' : 'agent'
  } else {
    role = actor
  }
  const d = decideAccess(role, permission)
  return d === 'allow' ? 'allowed' : d
}

async function call(actor: Actor | 'other', method: string, path: string): Promise<Result> {
  const headers: Record<string, string> = { Origin: ORIGIN }
  if (actor === 'api_key_read' && keys.read) headers.Authorization = `Bearer ${keys.read}`
  if (actor === 'api_key_write' && keys.write) headers.Authorization = `Bearer ${keys.write}`
  const client =
    actor === 'other' ? otherTenant : actor.startsWith('api_key') ? null : clients[actor as Actor]
  if (client?.cookie) headers.Cookie = client.cookie
  let body: string | undefined
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json'
    body = '{}'
  }
  const res = await t.app.request(path, { method, headers, body })
  const type = res.headers.get('content-type') ?? ''
  if (type.includes('text/event-stream')) {
    await res.body?.cancel()
    return { status: res.status, body: null, headers: res.headers }
  }
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    // cuerpo no JSON (p. ej. respuestas del protocolo tus)
  }
  return { status: res.status, body: parsed, headers: res.headers }
}

beforeAll(async () => {
  t = await buildIntApp()
  const reg = await registerTenant(t.app, 'Matriz Permisos X')
  clients.admin = reg.client
  clients.agent = (await addMember(t, reg.client, 'agent')).client
  clients.read_only = (await addMember(t, reg.client, 'read_only')).client
  clients.anonymous = new Client(t.app)
  for (const scope of ['read', 'write'] as const) {
    const res = await reg.client.post<ApiKeyCreated>('/v1/api-keys', {
      name: `matriz ${scope}`,
      scopes: [scope],
    })
    if (res.status !== 201) throw new Error(`api key: ${JSON.stringify(res.body)}`)
    keys[scope] = res.body.data.key
  }
  otherTenant = (await registerTenant(t.app, 'Matriz Permisos Y')).client

  const seen = new Set<string>()
  for (const r of t.app.routes) {
    if (r.method === 'ALL' || r.method === 'HEAD' || r.method === 'OPTIONS') continue
    if (!r.path.startsWith('/v1/') || externalRouteGroup(r.path)) continue
    const k = `${r.method} ${r.path}`
    if (seen.has(k)) continue
    seen.add(k)
    endpoints.push({ method: r.method, pattern: r.path })
  }
  endpoints = endpoints.sort((a, b) => a.pattern.localeCompare(b.pattern))
}, 120_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const ACTORS: Actor[] = [
  'admin',
  'agent',
  'read_only',
  'api_key_read',
  'api_key_write',
  'anonymous',
]

describe('matriz ruta × actor generada desde app.routes', () => {
  it('recorre TODAS las rutas de /v1 con los 6 actores y cumple la matriz', async () => {
    expect(endpoints.length).toBeGreaterThan(140)
    const failures: string[] = []
    const tally: Record<Expectation, number> = {
      unauthorized: 0,
      hidden: 0,
      forbidden: 0,
      allowed: 0,
    }
    for (const e of endpoints) {
      for (const actor of ACTORS) {
        const expected = expectationFor(actor, e)
        tally[expected]++
        const path = concretePath(e.pattern)
        const r = await call(actor, e.method, path)
        const label = `${actor} ${e.method} ${e.pattern} → ${r.status} (esperado ${expected})`
        if (r.headers.get('x-powered-by')) failures.push(`${label}: X-Powered-By`)
        const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
        switch (expected) {
          case 'unauthorized':
            if (r.status !== 401 || !same(r.body, GENERIC_UNAUTHORIZED)) failures.push(label)
            break
          case 'hidden':
            if (r.status !== 404 || !same(r.body, GENERIC_NOT_FOUND)) failures.push(label)
            break
          case 'forbidden':
            if (r.status !== 403 || !same(r.body, GENERIC_FORBIDDEN)) failures.push(label)
            break
          case 'allowed':
            if (r.status === 401 || r.status === 403) failures.push(label)
            else if (r.status === 404 && !same(r.body, GENERIC_NOT_FOUND))
              failures.push(`${label}: 404 no genérico ${JSON.stringify(r.body)}`)
            else if (r.status >= 500 && r.status !== 503)
              failures.push(`${label}: ${JSON.stringify(r.body)}`)
            break
        }
      }
    }
    console.info(
      `[matriz] ${endpoints.length} rutas × ${ACTORS.length} actores = ${endpoints.length * ACTORS.length} combinaciones`,
      tally,
    )
    expect(failures).toEqual([])
  }, 300_000)

  it('el 404 de "no permitido" es idéntico al de una ruta inexistente', async () => {
    for (const actor of ['agent', 'read_only', 'api_key_read'] as const) {
      const missing = await call(actor, 'GET', `/v1/no-existe-${randomUUID()}`)
      const hidden = await call(actor, 'GET', '/v1/audit-log')
      expect(hidden.status).toBe(404)
      expect(hidden.body).toEqual(missing.body)
      expect(hidden.headers.get('content-length')).toBe(missing.headers.get('content-length'))
    }
  })
})

/** Tabla de cada primer segmento de /v1 con ids propios (para buscar ids de OTRO tenant). */
const TABLE_OF: Record<string, string> = {
  properties: 'properties',
  owners: 'owners',
  leads: 'leads',
  conversations: 'conversations',
  escalations: 'escalations',
  appointments: 'appointments',
  documents: 'documents',
  users: 'users',
  'api-keys': 'api_keys',
  'excluded-contacts': 'excluded_contacts',
  whatsapp: 'whatsapp_channels',
}

describe('otro tenant: recurso ajeno = recurso inexistente', () => {
  it('cada ruta con :id responde igual (código y cuerpo) con un id ajeno que con uno inexistente', async () => {
    const andina = seed.tenant('andina')
    const foreign: Record<string, string> = {}
    for (const [segment, table] of Object.entries(TABLE_OF)) {
      const [row] = await t.su.unsafe(
        `select id from public.${table} where tenant_id = $1 limit 1`,
        [andina],
      )
      if (row?.id) foreign[segment] = String(row.id)
    }
    const [media] = await t.su.unsafe(
      'select id from public.property_media where tenant_id = $1 limit 1',
      [andina],
    )
    let compared = 0
    const failures: string[] = []
    for (const e of endpoints) {
      if (!e.pattern.includes('/:id')) continue
      const segment = e.pattern.split('/')[2] ?? ''
      const isMedia = e.pattern.startsWith('/v1/properties/media/')
      const id = isMedia ? (media?.id ? String(media.id) : undefined) : foreign[segment]
      if (!id) continue
      const foreignRes = await call('other', e.method, concretePath(e.pattern, { id }))
      const missingRes = await call('other', e.method, concretePath(e.pattern))
      compared++
      if (foreignRes.status >= 200 && foreignRes.status < 300) {
        failures.push(`${e.method} ${e.pattern}: ${foreignRes.status} con id ajeno`)
      } else if (
        foreignRes.status !== missingRes.status ||
        JSON.stringify(foreignRes.body) !== JSON.stringify(missingRes.body)
      ) {
        failures.push(
          `${e.method} ${e.pattern}: ajeno ${foreignRes.status} ${JSON.stringify(foreignRes.body)} ≠ inexistente ${missingRes.status} ${JSON.stringify(missingRes.body)}`,
        )
      }
    }
    console.info(`[matriz] otro tenant: ${compared} rutas con id comparadas`)
    expect(compared).toBeGreaterThan(60)
    expect(failures).toEqual([])
  }, 300_000)

  it('los listados no devuelven filas ni conteos de otro tenant', async () => {
    for (const path of ['/v1/properties', '/v1/leads', '/v1/owners', '/v1/escalations']) {
      const r = await call('other', 'GET', path)
      expect(r.status, path).toBe(200)
      const data = (r.body as { data: { items: unknown[]; total: number } }).data
      expect(data.total, path).toBe(0)
      expect(data.items, path).toEqual([])
    }
  })
})
