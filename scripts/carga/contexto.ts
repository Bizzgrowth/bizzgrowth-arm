/**
 * Contexto de medición: pools de `app_user` y `app_admin` sobre la base de carga con un logger
 * de Drizzle que captura cada sentencia (texto + parámetros) y el pool por el que salió, y un
 * `Scope` igual al que arma `middleware/auth.ts` (withTenant con RLS, lectura READ ONLY).
 */
import { drizzle } from 'drizzle-orm/postgres-js'
import type { AuthContext, RequestDb } from '../../apps/api/src/context'
import { createSqlClient, type Db } from '../../apps/api/src/db/client'
import * as schema from '../../apps/api/src/db/schema'
import { type TenantContext, withSystem, withTenant } from '../../apps/api/src/db/tenant'
import { createLogger } from '../../apps/api/src/lib/logger'
import type { Scope } from '../../apps/api/src/lib/scope'
import { conUrlDe, uid } from './entorno'

export type Pool = 'app' | 'admin'

export interface Capturada {
  pool: Pool
  sql: string
  params: unknown[]
}

export const capturadas: Capturada[] = []

function conCaptura(url: string, pool: Pool) {
  const client = createSqlClient(url, { max: 10 })
  const db = drizzle(client, {
    schema,
    logger: { logQuery: (sql, params) => capturadas.push({ pool, sql, params: [...params] }) },
  })
  return { client, db: db as unknown as Db }
}

export function crearConexiones(base: string) {
  const app = conCaptura(conUrlDe('DATABASE_URL', base), 'app')
  const admin = conCaptura(conUrlDe('DATABASE_ADMIN_URL', base), 'admin')
  return {
    app,
    admin,
    dbs: { app: app.db, admin: admin.db },
    data: {
      withTenant: <T>(ctx: TenantContext, fn: Parameters<typeof withTenant<T>>[2], o?: { readOnly?: boolean }) =>
        withTenant(app.db, ctx, fn, o),
      withSystem: <T>(fn: Parameters<typeof withSystem<T>>[1], o?: { readOnly?: boolean }) =>
        withSystem(admin.db, fn, o),
    },
    async cerrar() {
      await Promise.all([app.client.end({ timeout: 5 }), admin.client.end({ timeout: 5 })])
    },
  }
}

export type Conexiones = ReturnType<typeof crearConexiones>

/** Inmobiliaria `t` (1 = la grande) con su administrador (k = 1), igual que el SQL de carga. */
export function referencia(t: number) {
  return {
    tenantId: uid('t', t),
    adminId: uid('u', t * 1000 + 1),
    slug: `carga-${String(t).padStart(3, '0')}`,
  }
}

const log = createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'production' })

/** Scope de un administrador de la inmobiliaria `t` (como una petición con sesión). */
export function scopeDe(cx: Conexiones, t: number): Scope {
  const ref = referencia(t)
  const ctx: TenantContext = { tenantId: ref.tenantId, userId: ref.adminId, role: 'admin' }
  const auth: AuthContext = {
    userId: ref.adminId,
    sessionId: uid('s', t),
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
    email: `u1@${ref.slug}.test`,
    fullName: 'Medición',
    role: 'admin',
    tenant: { id: ref.tenantId, name: ref.slug, slug: ref.slug, logoUrl: null, plan: 'esencial' },
  }
  const db: RequestDb = {
    run: (fn, options) => withTenant(cx.dbs.app, ctx, fn, options),
    read: (fn) => withTenant(cx.dbs.app, ctx, fn, { readOnly: true }),
  }
  return { auth, db, log, clientIp: '127.0.0.1' }
}
