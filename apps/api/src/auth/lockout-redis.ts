import { LUA_NOW_MS, lua, type RedisHandle } from '../lib/redis/client'
import type { FailureCount, LockoutStore, LockPolicy } from './lockout-store'

/*
 * Bloqueos por intentos en Redis: misma semántica que `lockout-postgres.ts` (bloqueo
 * progresivo, fallos olvidados tras `windowSeconds` sin actividad contados desde el último fallo
 * o el fin del bloqueo), cada operación en un script Lua atómico con el reloj de Redis.
 * La clave caduca sola cuando ya no tendría efecto (bloqueo + ventana): nada que purgar.
 */

const FAIL = lua(`${LUA_NOW_MS}
local max = tonumber(ARGV[1])
local base = tonumber(ARGV[2])
local cap = tonumber(ARGV[3])
local window = tonumber(ARGV[4])
local d = redis.call('HMGET', KEYS[1], 'f', 'l', 'u')
local f = tonumber(d[1]) or 0
local last = tonumber(d[2]) or 0
local lockedUntil = tonumber(d[3]) or 0
if f == 0 or now - math.max(last, lockedUntil) > window then
  f = 1
else
  f = f + 1
end
local lock = 0
if f >= max then
  lock = math.min(base * 2 ^ (f - max), cap)
end
local untilMs = 0
if lock > 0 then
  untilMs = now + lock
end
redis.call('HSET', KEYS[1], 'f', f, 'l', tostring(now), 'u', tostring(untilMs))
redis.call('PEXPIRE', KEYS[1], math.ceil(lock + window))
return { f, math.ceil(lock) }
`)

const LOCKED_FOR = lua(`${LUA_NOW_MS}
local best = 0
for _, k in ipairs(KEYS) do
  local u = tonumber(redis.call('HGET', k, 'u')) or 0
  if u - now > best then
    best = u - now
  end
end
return math.ceil(best)
`)

/** Prefijos en Redis: bloqueos y marcas de un solo uso. */
export const LOCKOUT_PREFIX = 'lk:'
export const CLAIM_PREFIX = 'once:'

export function createRedisLockoutStore(
  redis: Pick<RedisHandle, 'client' | 'script'>,
): LockoutStore {
  const lk = (key: string) => `${LOCKOUT_PREFIX}${key}`
  const once = (key: string) => `${CLAIM_PREFIX}${key}`

  async function lockedFor(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0
    const ms = Number(await redis.script(LOCKED_FOR, keys.map(lk), []))
    return ms > 0 ? Math.ceil(ms / 1000) : 0
  }

  async function fail(key: string, policy: LockPolicy): Promise<FailureCount> {
    const reply = (await redis.script(
      FAIL,
      [lk(key)],
      [
        policy.max,
        policy.baseLockSeconds * 1000,
        policy.maxLockSeconds * 1000,
        policy.windowSeconds * 1000,
      ],
    )) as [number, number]
    return { failures: Number(reply[0]), lockSeconds: Math.ceil(Number(reply[1]) / 1000) }
  }

  async function clear(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    await redis.client.del(...keys.flatMap((k) => [lk(k), once(k)]))
  }

  async function claim(key: string, ttlSeconds: number): Promise<boolean> {
    const res = await redis.client.set(once(key), '1', 'PX', Math.ceil(ttlSeconds * 1000), 'NX')
    return res === 'OK'
  }

  return {
    kind: 'redis',
    lockedFor,
    fail,
    clear,
    claim,
    release: async (key) => {
      await redis.client.del(once(key))
    },
  }
}
