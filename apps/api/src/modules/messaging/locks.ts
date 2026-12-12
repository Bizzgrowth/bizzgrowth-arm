import type postgres from 'postgres'
import type { AppDeps } from '../../context'

/*
 * Locks advisory de SESIÓN de PostgreSQL en una conexión reservada del pool de sistema.
 * Sirven entre procesos/réplicas (a diferencia de los locks en memoria del bot v1) y no
 * mantienen una transacción abierta durante la E/S externa (IA, proveedor de WhatsApp).
 */

function rawAdmin(deps: Pick<AppDeps, 'dbs'>): postgres.Sql {
  const client = (deps.dbs.admin as unknown as { $client?: postgres.Sql }).$client
  if (!client) throw new Error('Pool de sistema sin cliente postgres.js')
  return client
}

/** Intenta tomar el lock; devuelve la función para liberarlo o null si está ocupado. */
export function tryKeyLock(
  deps: Pick<AppDeps, 'dbs'>,
  key: string,
): Promise<(() => Promise<void>) | null> {
  return tryKeyLocks(deps, [key])
}

/**
 * varios locks a la vez en UNA conexión reservada (todos o ninguno). El turno de respuesta
 * toma el del cliente y el de la conversación sin reservar dos conexiones del pool de sistema.
 */
export async function tryKeyLocks(
  deps: Pick<AppDeps, 'dbs'>,
  keys: readonly string[],
): Promise<(() => Promise<void>) | null> {
  const conn = await rawAdmin(deps).reserve()
  const taken: string[] = []
  const unlockAll = async () => {
    for (const k of taken.reverse()) await conn`select pg_advisory_unlock(hashtext(${k}))`
  }
  try {
    for (const key of keys) {
      const [row] = await conn<
        { ok: boolean }[]
      >`select pg_try_advisory_lock(hashtext(${key})) as ok`
      if (!row?.ok) {
        await unlockAll()
        conn.release()
        return null
      }
      taken.push(key)
    }
  } catch (err) {
    await unlockAll().catch(() => {})
    conn.release()
    throw err
  }
  return async () => {
    try {
      await unlockAll()
    } finally {
      conn.release()
    }
  }
}

/** Ejecuta `fn` con el lock tomado (espera a que se libere). */
export async function withKeyLock<T>(
  deps: Pick<AppDeps, 'dbs'>,
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const conn = await rawAdmin(deps).reserve()
  try {
    await conn`select pg_advisory_lock(hashtext(${key}))`
    try {
      return await fn()
    } finally {
      await conn`select pg_advisory_unlock(hashtext(${key}))`
    }
  } finally {
    conn.release()
  }
}
