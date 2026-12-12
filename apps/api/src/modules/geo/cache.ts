import { and, eq, gt, lt, sql } from 'drizzle-orm'
import { geoCache } from '../../db/schema'
import type { DataAccess } from '../../db/tenant'

/** Caché de respuestas de los proveedores (clave → JSON con vencimiento). */
export interface GeoCache {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, kind: string, payload: unknown, ttlMs: number): Promise<void>
}

/** Probabilidad de purgar filas vencidas en cada escritura (barato y sin job aparte). */
const PURGE_PROBABILITY = 0.02

/** Caché en PostgreSQL (`geo_cache`, solo app_admin). Compartida entre réplicas. */
export function createPgGeoCache(data: DataAccess, random: () => number = Math.random): GeoCache {
  return {
    async get<T>(key: string) {
      const [row] = await data.withSystem(
        (tx) =>
          tx
            .select({ payload: geoCache.payload })
            .from(geoCache)
            .where(and(eq(geoCache.key, key), gt(geoCache.expiresAt, sql`now()`)))
            .limit(1),
        { readOnly: true },
      )
      return row ? (row.payload as T) : undefined
    },
    async set(key, kind, payload, ttlMs) {
      const expiresAt = new Date(Date.now() + ttlMs)
      await data.withSystem(async (tx) => {
        await tx
          .insert(geoCache)
          .values({ key, kind, payload, expiresAt })
          .onConflictDoUpdate({
            target: geoCache.key,
            set: { kind, payload, expiresAt, createdAt: sql`now()` },
          })
        if (random() < PURGE_PROBABILITY) {
          await tx.delete(geoCache).where(lt(geoCache.expiresAt, sql`now()`))
        }
      })
    },
  }
}

/** Caché en memoria con límite de entradas (pruebas o respaldo si la BD falla). */
export function createMemoryGeoCache(maxEntries = 500): GeoCache {
  const map = new Map<string, { payload: unknown; expiresAt: number }>()
  return {
    async get<T>(key: string) {
      const hit = map.get(key)
      if (!hit) return undefined
      if (hit.expiresAt <= Date.now()) {
        map.delete(key)
        return undefined
      }
      // LRU: se reinserta al final.
      map.delete(key)
      map.set(key, hit)
      return hit.payload as T
    },
    async set(key, _kind, payload, ttlMs) {
      map.delete(key)
      map.set(key, { payload, expiresAt: Date.now() + ttlMs })
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value
        if (oldest === undefined) break
        map.delete(oldest)
      }
    },
  }
}
