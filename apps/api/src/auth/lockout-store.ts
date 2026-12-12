import type { Db } from '../db/client'
import { preferRedis, type RedisHandle } from '../lib/redis/client'
import { createPostgresLockoutStore } from './lockout-postgres'
import { createRedisLockoutStore } from './lockout-redis'

/*
 * ALMACÉN DE BLOQUEOS POR INTENTOS (ASVS 6.3.1 / 6.5, ISO 27001 A.8.5): lo usan el inicio de
 * sesión (`login-throttle.ts`) y la verificación en dos pasos (`two-factor-guard.ts`).
 *
 *  - `fail`: suma un fallo a una clave; con `max` fallos seguidos bloquea `baseLockSeconds`,
 *    que se duplica con cada fallo adicional hasta `maxLockSeconds`. Los fallos se olvidan tras
 *    `windowSeconds` sin actividad (contados desde el último fallo o el fin del bloqueo).
 *  - `lockedFor`: el bloqueo vigente más largo entre varias claves (cuenta + IP).
 *  - `claim`/`release`: marca de un solo uso con vigencia (anti-replay de códigos TOTP, aviso por
 *    correo como mucho uno por hora).
 *
 * Con Redis todo vive en Redis y PostgreSQL queda de RESPALDO: si Redis no responde, cada
 * operación va a `auth.login_throttle` y los bloqueos siguen funcionando. Los contadores no se
 * copian entre almacenes: al caer o volver Redis empiezan de cero (un atacante no controla la
 * disponibilidad de Redis, y el límite por IP y el de Better Auth siguen activos).
 */

export interface LockPolicy {
  max: number
  baseLockSeconds: number
  maxLockSeconds: number
  windowSeconds: number
}

export interface FailureCount {
  failures: number
  /** Bloqueo que dejó ESTE fallo (s; 0 = aún no bloquea). */
  lockSeconds: number
}

export interface LockoutStore {
  readonly kind: 'postgres' | 'redis'
  lockedFor(keys: string[]): Promise<number>
  fail(key: string, policy: LockPolicy): Promise<FailureCount>
  clear(keys: string[]): Promise<void>
  /** `true` si esta llamada tomó la marca (no existía o ya venció). */
  claim(key: string, ttlSeconds: number): Promise<boolean>
  release(key: string): Promise<void>
}

/** Redis con respaldo en PostgreSQL; sin Redis, solo PostgreSQL. */
export function createLockoutStore(adminDb: Db, redis?: RedisHandle): LockoutStore {
  const pg = createPostgresLockoutStore(adminDb)
  if (!redis) return pg
  const primary = createRedisLockoutStore(redis)
  const via = <T>(what: string, run: (s: LockoutStore) => Promise<T>) =>
    preferRedis(
      redis,
      () => run(primary),
      () => run(pg),
      what,
    )
  return {
    kind: 'redis',
    lockedFor: (keys) => via('bloqueos', (s) => s.lockedFor(keys)),
    fail: (key, policy) => via('bloqueos', (s) => s.fail(key, policy)),
    clear: (keys) => via('bloqueos', (s) => s.clear(keys)),
    claim: (key, ttl) => via('marcas', (s) => s.claim(key, ttl)),
    release: (key) => via('marcas', (s) => s.release(key)),
  }
}
