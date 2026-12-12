import { LUA_NOW_MS, lua, preferRedis, type RedisHandle } from './client'

/*
 * CONTADORES CON TTL («personas viendo ahora» y similares). Solo la utilidad: no
 * hay endpoint. Dos formas:
 *
 *  - Presencia (`touch`/`count`/`leave`): cuántos miembros DISTINTOS siguen vigentes en un
 *    alcance (p. ej. `vistas:propiedad:<id>`). Cada visitante renueva su presencia cada cierto
 *    tiempo con un id OPACO (un hash aleatorio por pestaña o sesión, nunca la IP ni el correo) y
 *    deja de contar al vencer su TTL. En Redis es un sorted set (miembro → vencimiento) que se
 *    poda en cada llamada; el alcance caduca solo cuando nadie lo renueva.
 *  - Contador simple (`increment`): suma y caduca `ttlSeconds` después del PRIMER incremento
 *    (ventana fija), p. ej. "visitas de la última hora" aproximadas.
 *
 * Sin Redis (o con Redis caído) se usa un respaldo en MEMORIA del proceso: con una sola réplica
 * da el mismo número; con varias, cada una cuenta lo suyo (aceptable para una cifra informativa).
 * Topes: `MAX_MEMBERS` por alcance (lo más viejo sale primero) para que nadie llene la memoria.
 */

export const TTL_COUNTER_PREFIX = 'ttl:'
/** Miembros como mucho por alcance. */
export const MAX_MEMBERS = 10_000

export interface TtlCounters {
  /** Marca `member` como presente `ttlSeconds` en `scope` y devuelve cuántos hay vigentes. */
  touch(scope: string, member: string, ttlSeconds: number): Promise<number>
  /** Miembros vigentes en `scope`. */
  count(scope: string): Promise<number>
  /** Quita a `member` de `scope` (al salir de la página). */
  leave(scope: string, member: string): Promise<void>
  /** Suma `by` a `key` (caduca `ttlSeconds` después del primer incremento) y devuelve el total. */
  increment(key: string, ttlSeconds: number, by?: number): Promise<number>
}

const TOUCH = lua(`${LUA_NOW_MS}
local ttl = tonumber(ARGV[2])
local maxMembers = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
redis.call('ZADD', KEYS[1], now + ttl, ARGV[1])
local n = redis.call('ZCARD', KEYS[1])
if n > maxMembers then
  redis.call('ZPOPMIN', KEYS[1], n - maxMembers)
  n = maxMembers
end
local last = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')
redis.call('PEXPIRE', KEYS[1], math.max(1, tonumber(last[2]) - now))
return n
`)

const COUNT = lua(`${LUA_NOW_MS}
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
return redis.call('ZCARD', KEYS[1])
`)

const INCREMENT = lua(`
local v = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return v
`)

export function createRedisTtlCounters(redis: Pick<RedisHandle, 'client' | 'script'>): TtlCounters {
  const k = (key: string) => `${TTL_COUNTER_PREFIX}${key}`
  return {
    async touch(scope, member, ttlSeconds) {
      const ms = Math.max(1, Math.ceil(ttlSeconds * 1000))
      return Number(await redis.script(TOUCH, [k(scope)], [member, ms, MAX_MEMBERS]))
    },
    async count(scope) {
      return Number(await redis.script(COUNT, [k(scope)], []))
    },
    async leave(scope, member) {
      await redis.client.zrem(k(scope), member)
    },
    async increment(key, ttlSeconds, by = 1) {
      const ms = Math.max(1, Math.ceil(ttlSeconds * 1000))
      return Number(await redis.script(INCREMENT, [k(key)], [Math.trunc(by), ms]))
    },
  }
}

/** Respaldo en memoria del proceso (mismas reglas; `now` inyectable para las pruebas). */
export function createMemoryTtlCounters(now: () => number = Date.now): TtlCounters {
  const scopes = new Map<string, Map<string, number>>()
  const counters = new Map<string, { value: number; expiresAt: number }>()

  function live(scope: string): Map<string, number> | undefined {
    const members = scopes.get(scope)
    if (!members) return undefined
    const t = now()
    for (const [m, exp] of members) if (exp <= t) members.delete(m)
    if (members.size === 0) scopes.delete(scope)
    return members.size ? members : undefined
  }

  return {
    async touch(scope, member, ttlSeconds) {
      const members = live(scope) ?? new Map<string, number>()
      members.delete(member)
      members.set(member, now() + ttlSeconds * 1000)
      // Map conserva el orden de inserción: el primero es el que menos renovó.
      while (members.size > MAX_MEMBERS) {
        const oldest = members.keys().next().value
        if (oldest === undefined) break
        members.delete(oldest)
      }
      scopes.set(scope, members)
      return members.size
    },
    async count(scope) {
      return live(scope)?.size ?? 0
    },
    async leave(scope, member) {
      live(scope)?.delete(member)
    },
    async increment(key, ttlSeconds, by = 1) {
      const t = now()
      const current = counters.get(key)
      const entry =
        current && current.expiresAt > t ? current : { value: 0, expiresAt: t + ttlSeconds * 1000 }
      entry.value += Math.trunc(by)
      counters.set(key, entry)
      for (const [name, c] of counters) if (c.expiresAt <= t) counters.delete(name)
      return entry.value
    },
  }
}

/** Redis si está; si no (o si falla), memoria del proceso. */
export function createTtlCounters(redis?: RedisHandle): TtlCounters {
  const memory = createMemoryTtlCounters()
  if (!redis) return memory
  const primary = createRedisTtlCounters(redis)
  const via = <T>(run: (c: TtlCounters) => Promise<T>) =>
    preferRedis(
      redis,
      () => run(primary),
      () => run(memory),
      'contadores con TTL',
    )
  return {
    touch: (scope, member, ttl) => via((c) => c.touch(scope, member, ttl)),
    count: (scope) => via((c) => c.count(scope)),
    leave: (scope, member) => via((c) => c.leave(scope, member)),
    increment: (key, ttl, by) => via((c) => c.increment(key, ttl, by)),
  }
}
