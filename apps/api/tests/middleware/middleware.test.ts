import { fail, ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { requestId } from 'hono/request-id'
import pino from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { rateLimitStoreKind } from '../../src/bootstrap'
import { loadEnv } from '../../src/config/env'
import type { AppEnv, AuthContext } from '../../src/context'
import { AppError } from '../../src/lib/errors'
import { authorizeRoute, redactResponse } from '../../src/middleware/authorize'
import { bodyLimit } from '../../src/middleware/body-limit'
import { clientIp } from '../../src/middleware/client-ip'
import {
  errorHandler,
  GENERIC_FORBIDDEN,
  GENERIC_NOT_FOUND,
  GENERIC_UNAUTHORIZED,
  mapPgError,
  notFoundHandler,
} from '../../src/middleware/error-handler'
import { MemoryRateLimitStore } from '../../src/middleware/rate-limit'
import { validate } from '../../src/middleware/validate'
import { testEnv } from '../../src/test-env'
import { buildUnitApp } from '../support/unit-app'

const silent = pino({ level: 'silent' })
const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()))
})

/** App mínima con el manejador de errores real. */
function mini(setup: (app: Hono<AppEnv>) => void) {
  const app = new Hono<AppEnv>()
  app.use(requestId())
  app.onError(errorHandler(silent))
  setup(app)
  return app
}

const fakeAuth = (role: AuthContext['role']): AuthContext => ({
  userId: '00000000-0000-4000-8000-000000000001',
  sessionId: 's',
  sessionExpiresAt: new Date(),
  email: 'x@y.test',
  fullName: 'X',
  role,
  tenant: {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'T',
    slug: 't',
    logoUrl: null,
    plan: 'esencial',
  },
})

describe('token bucket en memoria', () => {
  it('consume, bloquea y recarga con el tiempo', async () => {
    let now = 0
    const store = new MemoryRateLimitStore(() => now)
    expect((await store.take('k', 2, 60)).allowed).toBe(true)
    expect((await store.take('k', 2, 60)).allowed).toBe(true)
    const blocked = await store.take('k', 2, 60)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfter).toBe(30)
    now += 30_000 // recarga 1 ficha (2 por 60 s)
    expect((await store.take('k', 2, 60)).allowed).toBe(true)
    expect((await store.take('otra', 2, 60)).allowed).toBe(true)
  })

  it('RATE_LIMIT_STORE: postgres por defecto en producción, memoria en el resto', () => {
    const env = (NODE_ENV: string, store?: 'memory' | 'postgres') =>
      loadEnv({ ...testEnv, NODE_ENV }, { RATE_LIMIT_STORE: store })
    expect(rateLimitStoreKind(env('production'))).toBe('postgres')
    expect(rateLimitStoreKind(env('development'))).toBe('memory')
    expect(rateLimitStoreKind(env('test'))).toBe('memory')
    expect(rateLimitStoreKind(env('production', 'memory'))).toBe('memory')
    expect(rateLimitStoreKind(env('test', 'postgres'))).toBe('postgres')
  })
})

describe('rate limit por IP en la app', () => {
  it('responde 429 uniforme con Retry-After; /health solo se exime por la red interna', async () => {
    const built = buildUnitApp({ constants: { RATE_LIMIT_MAX: 2 } })
    closers.push(built.close)
    const h = { 'X-Forwarded-For': '203.0.113.7' }
    expect((await built.app.request('/nada', { headers: h })).status).toBe(404)
    expect((await built.app.request('/nada', { headers: h })).status).toBe(404)
    const res = await built.app.request('/nada', { headers: h })
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBeTruthy()
    expect(await res.json()).toMatchObject({ success: false, error: { code: 'RATE_LIMITED' } })
    // Otra IP tiene su propia cubeta. /health desde Internet (con la cabecera del proxy)
    // cuenta como cualquier otra ruta; el healthcheck del contenedor (sin ella) nunca se limita.
    expect(
      (await built.app.request('/nada', { headers: { 'X-Forwarded-For': '203.0.113.8' } })).status,
    ).toBe(404)
    expect((await built.app.request('/health', { headers: h })).status).toBe(429)
    expect((await built.app.request('/health')).status).toBe(200)
    // Las partes de una subida reanudable no gastan la cubeta por IP (sí la del tenant).
    const part = await built.app.request('/v1/properties/media/uploads/abc', {
      method: 'PATCH',
      headers: { ...h, 'Content-Type': 'application/offset+octet-stream' },
    })
    expect(part.status).toBe(401)
  })
})

describe('sesión en /v1', () => {
  it('sin cookie responde 401 UNAUTHORIZED', async () => {
    const built = buildUnitApp()
    closers.push(built.close)
    const res = await built.app.request('/v1/properties')
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } })
  })

  it('el webhook de Stripe rechaza peticiones sin firma válida', async () => {
    const built = buildUnitApp()
    closers.push(built.close)
    const res = await built.app.request('/webhooks/stripe', { method: 'POST', body: '{}' })
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
})

describe('validate()', () => {
  const app = mini((a) => {
    a.post('/x', validate('json', z.object({ n: z.number().int() })), (c) =>
      c.json(ok(c.req.valid('json'))),
    )
    a.get('/q', validate('query', z.object({ page: z.coerce.number().default(1) })), (c) =>
      c.json(ok(c.req.valid('query'))),
    )
  })

  it('400 VALIDATION_ERROR con issues', async () => {
    const res = await app.request('/x', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 'uno' }),
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { code: string; details: { path: string[] }[] } }
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(body.error.details[0]?.path).toEqual(['n'])
  })

  it('JSON mal formado → 400 BAD_REQUEST', async () => {
    const res = await app.request('/x', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{mal',
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({
      error: { code: 'BAD_REQUEST', message: 'JSON mal formado' },
    })
  })

  it('aplica coerción y defaults', async () => {
    const res = await app.request('/q')
    expect(await res.json()).toEqual(ok({ page: 1 }))
  })
})

describe('bodyLimit()', () => {
  it('413 PAYLOAD_TOO_LARGE', async () => {
    const app = mini((a) => {
      a.post('/x', bodyLimit(10), async (c) => c.json(ok(await c.req.text())))
    })
    const res = await app.request('/x', { method: 'POST', body: 'x'.repeat(100) })
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } })
  })
})

describe('autorización central (matriz de contracts) y errores sin fuga', () => {
  const app = (role: AuthContext['role'], apiKey?: AuthContext['apiKey']) =>
    mini((a) => {
      a.notFound(notFoundHandler)
      a.use(async (c, next) => {
        c.set('auth', { ...fakeAuth(role), apiKey })
        c.set('log', silent)
        await next()
      })
      a.use('/v1/*', authorizeRoute())
      a.use('/v1/*', redactResponse())
      a.post('/v1/properties', (c) => c.json(ok(true)))
      a.get('/v1/properties', (c) =>
        c.json(ok({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 })),
      )
      a.post('/v1/users/invite', (c) => c.json(ok(true)))
      a.get('/v1/billing', (c) => c.json(ok(true)))
      a.get('/v1/owners/:id', (c) =>
        c.json(ok({ id: c.req.param('id'), phone: '+573001234567', email: 'ana@correo.co' })),
      )
      a.post('/v1/dashboard/chat', (c) => c.json(ok(true)))
      a.delete('/v1/dashboard/chat/history', (c) => c.json(ok(true)))
      a.get('/v1/sin-permiso-declarado', (c) => c.json(ok(true)))
    })

  it('read_only: lee, no escribe (403 genérico) salvo su chat; módulos ocultos → 404 genérico', async () => {
    const a = app('read_only')
    expect((await a.request('/v1/properties')).status).toBe(200)
    const denied = await a.request('/v1/properties', { method: 'POST' })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(GENERIC_FORBIDDEN)
    expect((await a.request('/v1/dashboard/chat', { method: 'POST' })).status).toBe(200)
    expect((await a.request('/v1/dashboard/chat/history', { method: 'DELETE' })).status).toBe(200)
    // Facturación no existe para read_only: idéntico a una ruta inexistente.
    const hidden = await a.request('/v1/billing')
    const missing = await a.request('/v1/no-existe')
    expect(hidden.status).toBe(404)
    expect(await hidden.json()).toEqual(GENERIC_NOT_FOUND)
    expect(await missing.json()).toEqual(GENERIC_NOT_FOUND)
    // Ve el directorio del equipo (team:read) pero no lo gestiona → 403.
    expect((await a.request('/v1/users/invite', { method: 'POST' })).status).toBe(403)
  })

  it('agent escribe propiedades; la gestión del equipo es 403 (ve el directorio), facturación 404', async () => {
    const a = app('agent')
    expect((await a.request('/v1/properties', { method: 'POST' })).status).toBe(200)
    expect((await a.request('/v1/users/invite', { method: 'POST' })).status).toBe(403)
    expect((await a.request('/v1/billing')).status).toBe(404)
  })

  it('admin puede todo; una ruta sin permiso declarado responde 404 (deny by default)', async () => {
    const a = app('admin')
    expect((await a.request('/v1/users/invite', { method: 'POST' })).status).toBe(200)
    expect((await a.request('/v1/billing')).status).toBe(200)
    expect((await a.request('/v1/sin-permiso-declarado')).status).toBe(404)
  })

  it('read_only ve los contactos enmascarados; agent y admin completos', async () => {
    const url = '/v1/owners/00000000-0000-4000-8000-000000000009'
    const ro = (await (await app('read_only').request(url)).json()) as {
      data: { phone: string; email: string }
    }
    expect(ro.data.phone).toBe('+57••••••67')
    expect(ro.data.email).toBe('a•••@•••')
    const ag = (await (await app('agent').request(url)).json()) as { data: { phone: string } }
    expect(ag.data.phone).toBe('+573001234567')
  })

  it('API key: fuera del registro público → 404; scope insuficiente → 403', async () => {
    const key = {
      id: '00000000-0000-4000-8000-0000000000aa',
      name: 'k',
      scopes: ['read' as const],
      rateLimitPerMinute: 60,
      expiresAt: null,
    }
    const a = app('read_only', key)
    expect((await a.request('/v1/properties')).status).toBe(200)
    expect((await a.request('/v1/properties', { method: 'POST' })).status).toBe(403)
    expect((await a.request('/v1/dashboard/chat', { method: 'POST' })).status).toBe(404)
  })
})

describe('cuerpos genéricos de error', () => {
  it('todo 404 y 403 tienen el mismo cuerpo, sin importar el mensaje interno', async () => {
    const a = mini((x) => {
      x.notFound(notFoundHandler)
      x.get('/v1/a', () => {
        throw new AppError(404, 'NOT_FOUND', 'Propiedad no encontrada')
      })
      x.get('/v1/b', () => {
        throw new AppError(403, 'TENANT_MISMATCH', 'El tenant no coincide')
      })
      x.get('/v1/c', () => {
        throw new AppError(401, 'UNAUTHORIZED', 'API key revocada')
      })
    })
    expect(await (await a.request('/v1/a')).json()).toEqual(GENERIC_NOT_FOUND)
    expect(await (await a.request('/v1/zzz')).json()).toEqual(GENERIC_NOT_FOUND)
    expect(await (await a.request('/v1/b')).json()).toEqual(GENERIC_FORBIDDEN)
    expect(await (await a.request('/v1/c')).json()).toEqual(GENERIC_UNAUTHORIZED)
  })
})

describe('IP del cliente', () => {
  const app = (trust: boolean) =>
    mini((a) => {
      a.use(clientIp(trust))
      a.get('/ip', (c) => c.text(c.var.clientIp))
    })
  it('usa el último salto de X-Forwarded-For solo si se confía en el proxy', async () => {
    const h = { 'X-Forwarded-For': '1.1.1.1, 203.0.113.9' }
    expect(await (await app(true).request('/ip', { headers: h })).text()).toBe('203.0.113.9')
    expect(await (await app(false).request('/ip', { headers: h })).text()).toBe('unknown')
  })

  it('SEC-04: sin respaldo a X-Real-IP (lo manda el cliente) ni valores que no son IP', async () => {
    const ip = async (headers: Record<string, string>) =>
      (await app(true).request('/ip', { headers })).text()
    expect(await ip({ 'X-Real-IP': '9.9.9.9' })).toBe('unknown')
    expect(await ip({ 'X-Forwarded-For': '1.1.1.1, inventada', 'X-Real-IP': '9.9.9.9' })).toBe(
      'unknown',
    )
    expect(await ip({ 'X-Forwarded-For': '::ffff:203.0.113.4' })).toBe('203.0.113.4')
    expect(await ip({ 'X-Forwarded-For': ' 2001:db8::7 ' })).toBe('2001:db8::7')
  })
})

describe('traducción de errores de PostgreSQL', () => {
  it('23505 → 409 con mensaje por restricción', () => {
    expect(
      mapPgError({ code: '23505', message: 'dup', constraint_name: 'idx_owners_tenant_phone' }),
    ).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      message: 'Ya existe un propietario con este teléfono',
    })
    expect(
      mapPgError({ code: '23505', message: 'dup', constraint_name: 'user_email_unique' })?.code,
    ).toBe('USER_ALREADY_EXISTS')
  })

  it('check_violation del límite de plan → 402 PLAN_LIMIT con N/M', () => {
    const m = mapPgError({
      code: '23514',
      message: 'Limite de propiedades alcanzado (2/2). Actualiza tu plan para crear mas.',
    })
    expect(m).toMatchObject({
      status: 402,
      code: 'PLAN_LIMIT',
      details: { resource: 'properties', current: 2, limit: 2 },
    })
    expect(
      mapPgError({ code: '23514', message: 'violates check', constraint_name: 'x' })?.status,
    ).toBe(400)
  })

  it('RLS/permisos → 403; FK → 400/409; otros → undefined', () => {
    expect(
      mapPgError({ code: '42501', message: 'new row violates row-level security policy' })?.status,
    ).toBe(403)
    expect(mapPgError({ code: '23503', message: 'insert or update violates fk' })?.status).toBe(400)
    expect(
      mapPgError({ code: '23503', message: 'update or delete on table violates fk' })?.status,
    ).toBe(409)
    expect(mapPgError({ code: '99999', message: 'x' })).toBeUndefined()
  })

  it('el manejador busca el error de PG en `cause` (envoltura de Drizzle)', async () => {
    const app = mini((a) => {
      a.get('/x', () => {
        throw new Error('Failed query', {
          cause: { code: '23505', message: 'dup', constraint_name: 'idx_leads_tenant_phone' },
        })
      })
      a.get('/y', () => {
        throw new AppError(402, 'PLAN_LIMIT', 'límite', { resource: 'users', current: 3, limit: 3 })
      })
      a.get('/z', () => {
        throw new Error('boom')
      })
    })
    const x = await app.request('/x')
    expect(x.status).toBe(409)
    expect(await x.json()).toEqual(
      // Sin nombre de la restricción (no se filtran nombres de tablas/índices).
      fail('CONFLICT', 'Ya existe un lead con este teléfono'),
    )
    expect((await app.request('/y')).status).toBe(402)
    const z = await app.request('/z')
    expect(z.status).toBe(500)
    expect(await z.json()).toEqual(fail('INTERNAL_ERROR', 'Error interno del servidor'))
  })
})
