import { sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { loginThrottle } from '../db/schema'
import { withSystem } from '../db/tenant'
import { ipBucket } from '../lib/ip-bucket'
import { createPostgresLockoutStore, lockSeconds } from './lockout-postgres'
import type { LockoutStore, LockPolicy } from './lockout-store'

export { lockSeconds }

/**
 * Bloqueo progresivo de inicio de sesión (ASVS 6.3.1 / 6.1.1, ISO 27001 A.8.5) sobre el almacén
 * de bloqueos (`lockout-store.ts`: Redis con respaldo en PostgreSQL `auth.login_throttle`, o
 * solo PostgreSQL sin Redis; vale con varias réplicas).
 *
 *  - Por CUENTA (`acct:<correo>`): tras `accountMax` fallos, bloqueo de `baseLockSeconds`
 *    que se duplica con cada fallo adicional hasta `maxLockSeconds`. La clave es el correo
 *    escrito, exista o no la cuenta: el comportamiento no revela si existe.
 *  - Por IP (`ip:<ip>`): igual con `ipMax` (relleno de credenciales contra muchas cuentas).
 *  - Desbloqueo: por tiempo; al iniciar sesión bien (cuenta) o al restablecer la contraseña
 *    por correo (`reset`). Los fallos se olvidan tras `windowSeconds` sin actividad.
 */
export interface ThrottleOptions {
  accountMax: number
  ipMax: number
  baseLockSeconds: number
  maxLockSeconds: number
  windowSeconds: number
}

export const DEFAULT_THROTTLE: ThrottleOptions = {
  accountMax: 5,
  ipMax: 20,
  baseLockSeconds: 60,
  maxLockSeconds: 3600,
  windowSeconds: 900,
}

export interface LockState {
  locked: boolean
  /** Segundos hasta poder intentar de nuevo. */
  retryAfter: number
}

export interface FailureResult {
  accountFailures: number
  /** Esta petición dejó la CUENTA bloqueada (para avisar por correo). */
  accountLockedNow: boolean
  retryAfter: number
}

export const accountKey = (email: string) => `acct:${email.trim().toLowerCase()}`
/** IPv6 por /64 (SEC-47): todo el prefijo de un cliente comparte el bloqueo. */
export const ipKey = (ip: string) => `ip:${ipBucket(ip)}`
const noticeKey = (email: string) => `notice:${accountKey(email)}`

/** Aviso por correo del bloqueo: como mucho uno por hora por cuenta. */
const LOCK_NOTICE_SECONDS = 3600

export function createLoginThrottle(
  adminDb: Db,
  opts: ThrottleOptions = DEFAULT_THROTTLE,
  store: LockoutStore = createPostgresLockoutStore(adminDb),
) {
  const policy = (max: number): LockPolicy => ({
    max,
    baseLockSeconds: opts.baseLockSeconds,
    maxLockSeconds: opts.maxLockSeconds,
    windowSeconds: opts.windowSeconds,
  })

  /** ¿La cuenta o la IP están bloqueadas ahora? */
  async function check(email: string, ip: string): Promise<LockState> {
    const retryAfter = await store.lockedFor([accountKey(email), ipKey(ip)])
    return { locked: retryAfter > 0, retryAfter }
  }

  async function recordFailure(email: string, ip: string): Promise<FailureResult> {
    const [acct, byIp] = await Promise.all([
      store.fail(accountKey(email), policy(opts.accountMax)),
      store.fail(ipKey(ip), policy(opts.ipMax)),
    ])
    return {
      accountFailures: acct.failures,
      accountLockedNow: acct.lockSeconds > 0,
      retryAfter: Math.max(acct.lockSeconds, byIp.lockSeconds),
    }
  }

  /** Olvida los fallos de la cuenta (inicio de sesión correcto o contraseña restablecida). */
  async function reset(email: string): Promise<void> {
    await store.clear([accountKey(email), noticeKey(email)])
  }

  /**
   * Marca el aviso por correo del bloqueo; devuelve `true` si corresponde enviarlo (como
   * mucho uno por hora por cuenta, para no convertir el bloqueo en spam).
   */
  function claimLockNotice(email: string): Promise<boolean> {
    return store.claim(noticeKey(email), LOCK_NOTICE_SECONDS)
  }

  /** Borra filas viejas sin bloqueo vigente del respaldo en PostgreSQL (mantenimiento). */
  async function purge(olderThanHours = 24): Promise<number> {
    const rows = await withSystem(adminDb, (tx) =>
      tx
        .delete(loginThrottle)
        .where(
          sql`${loginThrottle.lastFailureAt} < now() - make_interval(hours => ${olderThanHours}) and (${loginThrottle.lockedUntil} is null or ${loginThrottle.lockedUntil} < now())`,
        )
        .returning({ key: loginThrottle.key }),
    )
    return rows.length
  }

  return { check, recordFailure, reset, claimLockNotice, purge, options: opts, store }
}

export type LoginThrottle = ReturnType<typeof createLoginThrottle>
