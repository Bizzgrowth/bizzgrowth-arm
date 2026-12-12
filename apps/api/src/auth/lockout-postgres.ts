import { eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { loginThrottle } from '../db/schema'
import { withSystem } from '../db/tenant'
import type { FailureCount, LockoutStore, LockPolicy } from './lockout-store'

/** Segundos de bloqueo tras `failures` fallos seguidos (0 por debajo de `max`): 1, 2, 4… min. */
export function lockSeconds(
  failures: number,
  max: number,
  opts: Pick<LockPolicy, 'baseLockSeconds' | 'maxLockSeconds'>,
): number {
  if (failures < max) return 0
  return Math.min(opts.baseLockSeconds * 2 ** (failures - max), opts.maxLockSeconds)
}

/**
 * Bloqueos en PostgreSQL (`auth.login_throttle`, pool de app_admin): el almacén de siempre del
 * inicio de sesión y el RESPALDO cuando Redis no está. Sobrevive reinicios y vale entre réplicas;
 * cada fallo bloquea su fila (`FOR UPDATE`), correcto con peticiones simultáneas.
 * Las marcas de un solo uso (`claim`) son filas con `locked_until` = fin de la vigencia.
 */
export function createPostgresLockoutStore(adminDb: Db): LockoutStore {
  async function lockedFor(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0
    const rows = await withSystem(
      adminDb,
      (tx) =>
        tx
          .select({ lockedUntil: loginThrottle.lockedUntil })
          .from(loginThrottle)
          .where(inArray(loginThrottle.key, keys)),
      { readOnly: true },
    )
    const now = Date.now()
    const until = Math.max(0, ...rows.map((r) => r.lockedUntil?.getTime() ?? 0))
    return until > now ? Math.ceil((until - now) / 1000) : 0
  }

  async function fail(key: string, policy: LockPolicy): Promise<FailureCount> {
    return withSystem(adminDb, async (tx) => {
      await tx.insert(loginThrottle).values({ key, failures: 0 }).onConflictDoNothing()
      const [row] = await tx
        .select()
        .from(loginThrottle)
        .where(eq(loginThrottle.key, key))
        .for('update')
      const now = new Date()
      const lastActivity = Math.max(
        row?.lastFailureAt.getTime() ?? 0,
        row?.lockedUntil?.getTime() ?? 0,
      )
      const stale =
        !row || row.failures === 0 || now.getTime() - lastActivity > policy.windowSeconds * 1000
      const failures = stale ? 1 : (row?.failures ?? 0) + 1
      const secs = lockSeconds(failures, policy.max, policy)
      const lockedUntil = secs > 0 ? new Date(now.getTime() + secs * 1000) : null
      await tx
        .update(loginThrottle)
        .set({ failures, lastFailureAt: now, lockedUntil })
        .where(eq(loginThrottle.key, key))
      return { failures, lockSeconds: secs }
    })
  }

  async function clear(keys: string[]): Promise<void> {
    if (keys.length === 0) return
    await withSystem(adminDb, (tx) =>
      tx.delete(loginThrottle).where(inArray(loginThrottle.key, keys)),
    )
  }

  async function claim(key: string, ttlSeconds: number): Promise<boolean> {
    const rows = await withSystem(adminDb, (tx) =>
      tx.execute<{ key: string }>(sql`
        insert into auth.login_throttle as t (key, failures, locked_until, last_failure_at)
        values (${key}, 0, now() + make_interval(secs => ${ttlSeconds}), now())
        on conflict (key) do update set
          locked_until = excluded.locked_until,
          last_failure_at = excluded.last_failure_at
        where t.locked_until is null or t.locked_until <= now()
        returning t.key`),
    )
    return rows.length > 0
  }

  return {
    kind: 'postgres',
    lockedFor,
    fail,
    clear,
    claim,
    release: (key) => clear([key]),
  }
}
