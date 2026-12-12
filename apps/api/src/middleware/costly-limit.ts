import type { MiddlewareHandler } from 'hono'
import type { AppDeps, AppEnv } from '../context'
import { AppError } from '../lib/errors'

/*
 * LÍMITES DE OPERACIONES COSTOSAS (SEC-48). El límite general de /v1 (por inmobiliaria,
 * `RATE_LIMIT_TENANT_MAX` por minuto) deja hacer cientos de exportaciones completas de un titular,
 * "Publicar todo" (encola TODAS las propiedades) o recalcular el dashboard en bucle. Cada
 * operación costosa tiene además dos cubetas en el mismo almacén del limitador (PostgreSQL
 * compartido entre réplicas en producción):
 *  - por actor: el usuario o la API key (`u:<id>` / `k:<id>`);
 *  - por inmobiliaria: todos sus usuarios y claves juntos.
 * Los números son un SUPUESTO técnico (no regla de negocio): holgados para el uso real del
 * panel y se ajustan aquí. Con `RATE_LIMIT_ENABLED=false` no aplican (como el resto).
 */

export interface Bucket {
  capacity: number
  windowSeconds: number
}

export interface CostlyLimit {
  perActor: Bucket
  perTenant: Bucket
}

const MIN = 60
const HOUR = 3600

export const COSTLY_LIMITS = {
  /** Exportar TODOS los datos de un titular (Ley 1581, admin). */
  leadExport: {
    perActor: { capacity: 10, windowSeconds: 10 * MIN },
    perTenant: { capacity: 60, windowSeconds: HOUR },
  },
  /** Descargar el listado de leads en CSV (hasta miles de filas con sus insignias calculadas). */
  leadListExport: {
    perActor: { capacity: 10, windowSeconds: 10 * MIN },
    perTenant: { capacity: 60, windowSeconds: HOUR },
  },
  /** Suprimir los datos de un titular (admin, irreversible). */
  leadSuppress: {
    perActor: { capacity: 10, windowSeconds: 10 * MIN },
    perTenant: { capacity: 60, windowSeconds: HOUR },
  },
  /** Registrar, prorrogar o cerrar solicitudes de titulares. */
  dataRequestWrite: {
    perActor: { capacity: 30, windowSeconds: 10 * MIN },
    perTenant: { capacity: 300, windowSeconds: HOUR },
  },
  /** "Publicar todo" en Wasi/Notion (encola todas las propiedades). */
  externalPublishAll: {
    perActor: { capacity: 3, windowSeconds: HOUR },
    perTenant: { capacity: 6, windowSeconds: HOUR },
  },
  /** "Sincronizar ahora" de una propiedad. */
  externalSyncNow: {
    perActor: { capacity: 30, windowSeconds: 10 * MIN },
    perTenant: { capacity: 120, windowSeconds: 10 * MIN },
  },
  /** Estadísticas del dashboard (varias agregaciones de 12 semanas). */
  dashboardStats: {
    perActor: { capacity: 30, windowSeconds: MIN },
    perTenant: { capacity: 300, windowSeconds: MIN },
  },
  /** respuesta sugerida por la IA (además del tope diario por inmobiliaria). */
  replySuggest: {
    perActor: { capacity: 12, windowSeconds: MIN },
    perTenant: { capacity: 120, windowSeconds: MIN },
  },
  /** Reportes por asesor y período (consultas sobre mensajes y citas del período). */
  dashboardReports: {
    perActor: { capacity: 20, windowSeconds: MIN },
    perTenant: { capacity: 120, windowSeconds: MIN },
  },
} as const satisfies Record<string, CostlyLimit>

export type CostlyOperation = keyof typeof COSTLY_LIMITS

function rateLimited(retryAfter: number): AppError {
  return new AppError(
    429,
    'RATE_LIMITED',
    `Demasiadas solicitudes. Intenta de nuevo en ${retryAfter} s`,
    { retryAfter },
  )
}

/** Middleware de una operación costosa de /v1 (después de `requireAuth`). */
export function costlyLimit(
  deps: Pick<AppDeps, 'rateLimiter'>,
  operation: CostlyOperation,
): MiddlewareHandler<AppEnv> {
  const limit: CostlyLimit = COSTLY_LIMITS[operation]
  return async (c, next) => {
    if (!deps.rateLimiter.options.enabled) return next()
    const auth = c.var.auth
    const actor = auth.apiKey ? `k:${auth.apiKey.id}` : `u:${auth.userId}`
    const buckets: [string, Bucket][] = [
      [`costly:${operation}:${actor}`, limit.perActor],
      [`costly:${operation}:t:${auth.tenant.id}`, limit.perTenant],
    ]
    for (const [key, b] of buckets) {
      const r = await deps.rateLimiter.store.take(key, b.capacity, b.windowSeconds)
      if (!r.allowed) {
        c.header('Retry-After', String(r.retryAfter))
        throw rateLimited(r.retryAfter)
      }
    }
    return next()
  }
}
