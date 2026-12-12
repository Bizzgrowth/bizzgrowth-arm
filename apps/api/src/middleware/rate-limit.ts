import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../context'
import { AppError } from '../lib/errors'

/**
 * Limitador de tasa con "token bucket": cada clave tiene `capacity` fichas que se recargan
 * linealmente en `windowSeconds`; cada petición permitida consume una (las rechazadas no).
 *
 * Almacenes (`RATE_LIMIT_STORE`, docs/arquitectura/API.md §8):
 *  - `memory` (`MemoryRateLimitStore`): por proceso. Con varias réplicas el límite efectivo se
 *    multiplica por el número de réplicas; sirve para desarrollo y pruebas.
 *  - `postgres` (`PostgresRateLimitStore`, `rate-limit-postgres.ts`): estado compartido entre
 *    réplicas en `rate_limit_buckets`, una consulta atómica por petición. Por defecto en
 *    producción.
 *  - `redis` (`rate-limit-redis.ts`): con `REDIS_URL`, las cubetas viven en Redis (script
 *    Lua atómico) y el almacén anterior queda de respaldo si Redis no responde.
 */
export interface RateLimitResult {
  allowed: boolean
  remaining: number
  /** Segundos hasta tener una ficha disponible. */
  retryAfter: number
}

export interface RateLimitStore {
  readonly kind: 'memory' | 'postgres' | 'redis'
  take(key: string, capacity: number, windowSeconds: number): Promise<RateLimitResult>
}

interface Bucket {
  tokens: number
  updatedAt: number
}

export class MemoryRateLimitStore implements RateLimitStore {
  readonly kind = 'memory' as const
  private readonly buckets = new Map<string, Bucket>()
  private lastSweep = Date.now()

  constructor(private readonly now: () => number = Date.now) {}

  async take(key: string, capacity: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = this.now()
    const ratePerMs = capacity / (windowSeconds * 1000)
    this.sweep(now, windowSeconds)
    const b = this.buckets.get(key) ?? { tokens: capacity, updatedAt: now }
    b.tokens = Math.min(capacity, b.tokens + (now - b.updatedAt) * ratePerMs)
    b.updatedAt = now
    let allowed = false
    if (b.tokens >= 1) {
      b.tokens -= 1
      allowed = true
    }
    this.buckets.set(key, b)
    return {
      allowed,
      remaining: Math.floor(b.tokens),
      retryAfter: allowed ? 0 : Math.ceil((1 - b.tokens) / ratePerMs / 1000),
    }
  }

  /** Limpia cubetas llenas (inactivas) cada minuto para no crecer sin límite. */
  private sweep(now: number, windowSeconds: number) {
    if (now - this.lastSweep < 60_000) return
    this.lastSweep = now
    for (const [k, b] of this.buckets) {
      if (now - b.updatedAt > windowSeconds * 1000) this.buckets.delete(k)
    }
  }

  get size() {
    return this.buckets.size
  }
}

export interface RateLimiterOptions {
  enabled: boolean
  windowSeconds: number
  store?: RateLimitStore
}

export class RateLimiter {
  readonly store: RateLimitStore
  constructor(readonly options: RateLimiterOptions) {
    this.store = options.store ?? new MemoryRateLimitStore()
  }

  /**
   * Middleware: `name` separa cubetas (p. ej. 'ip', 'auth', 'tenant'); `keyOf` devuelve la
   * clave (IP, tenant…) o null para no limitar esa petición.
   */
  middleware(
    name: string,
    capacity: number,
    keyOf: (c: Parameters<MiddlewareHandler<AppEnv>>[0]) => string | null,
    windowSeconds = this.options.windowSeconds,
  ): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
      if (!this.options.enabled) return next()
      const key = keyOf(c)
      if (!key) return next()
      const r = await this.store.take(`${name}:${key}`, capacity, windowSeconds)
      c.header('RateLimit-Limit', String(capacity))
      c.header('RateLimit-Remaining', String(Math.max(0, r.remaining)))
      if (!r.allowed) {
        c.header('Retry-After', String(r.retryAfter))
        throw new AppError(
          429,
          'RATE_LIMITED',
          `Demasiadas solicitudes. Intenta de nuevo en ${r.retryAfter} s`,
          { retryAfter: r.retryAfter },
        )
      }
      return next()
    }
  }
}
