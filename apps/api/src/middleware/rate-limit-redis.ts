import { LUA_NOW_MS, lua, preferRedis, type RedisHandle } from '../lib/redis/client'
import type { RateLimitResult, RateLimitStore } from './rate-limit'

/*
 * Limitador en Redis: el MISMO token bucket que `MemoryRateLimitStore` y
 * `PostgresRateLimitStore` (capacidad `cap`, recarga lineal en `window`, los rechazos no
 * consumen), en un script Lua: leer, recargar, consumir y fijar la caducidad es UNA operación
 * atómica en Redis (sin carreras entre réplicas ni peticiones simultáneas) y el reloj es el de
 * Redis (`TIME`), igual para todas las réplicas.
 *
 * La cubeta caduca (PEXPIRE) justo cuando estaría llena: una cubeta llena equivale a no tenerla,
 * así Redis no guarda nada de los clientes inactivos (sin limpieza aparte).
 *
 * `FailoverRateLimitStore`: Redis si está conectado; si no, el almacén de siempre (PostgreSQL en
 * producción). Los contadores no se copian de uno a otro: al caer o volver Redis, cada clave
 * empieza con la cubeta llena (como mucho una ventana de cupo extra, un minuto en el límite
 * general).
 */

const TOKEN_BUCKET = lua(`${LUA_NOW_MS}
local cap = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local rate = cap / window
local b = redis.call('HMGET', KEYS[1], 'tk', 'ts')
local tokens = tonumber(b[1])
local ts = tonumber(b[2])
if tokens == nil or ts == nil then
  tokens = cap
else
  tokens = math.min(cap, tokens + math.max(0, now - ts) * rate)
end
local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end
redis.call('HSET', KEYS[1], 'tk', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', KEYS[1], math.max(1, math.ceil((cap - tokens) / rate)))
return { allowed, tostring(tokens) }
`)

/** Prefijo de las cubetas del limitador en Redis. */
export const RATE_LIMIT_PREFIX = 'rl:'

export class RedisRateLimitStore implements RateLimitStore {
  readonly kind = 'redis' as const

  constructor(private readonly redis: Pick<RedisHandle, 'script'>) {}

  async take(key: string, capacity: number, windowSeconds: number): Promise<RateLimitResult> {
    const cap = Math.max(1, capacity)
    const reply = (await this.redis.script(
      TOKEN_BUCKET,
      [`${RATE_LIMIT_PREFIX}${key}`],
      [cap, windowSeconds * 1000],
    )) as [number, string]
    const allowed = Number(reply[0]) === 1
    const tokens = Number(reply[1])
    const ratePerSecond = cap / windowSeconds
    return {
      allowed,
      remaining: Math.max(0, Math.floor(tokens)),
      retryAfter: allowed ? 0 : Math.max(1, Math.ceil((1 - tokens) / ratePerSecond)),
    }
  }
}

/** Redis con respaldo: si Redis no responde, `fallback` (PostgreSQL en producción). */
export class FailoverRateLimitStore implements RateLimitStore {
  readonly kind = 'redis' as const
  private readonly primary: RedisRateLimitStore

  constructor(
    private readonly redis: RedisHandle,
    readonly fallback: RateLimitStore,
  ) {
    this.primary = new RedisRateLimitStore(redis)
  }

  take(key: string, capacity: number, windowSeconds: number): Promise<RateLimitResult> {
    return preferRedis(
      this.redis,
      () => this.primary.take(key, capacity, windowSeconds),
      () => this.fallback.take(key, capacity, windowSeconds),
      'limitador',
    )
  }
}
