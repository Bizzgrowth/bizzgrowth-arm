import type { PropertyType, PublicPropertyPage } from '@inmobiliaria/contracts'
import { type SQL, sql } from 'drizzle-orm'
import type { Db, Tx } from '../../db/client'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp } from '../../db/schema'
import { createTtlCache } from '../../lib/ttl-cache'

/*
 * Facetas del catálogo público (ciudades, zonas, estratos, amenidades y tipos con oferta). No
 * dependen de los filtros de la búsqueda, solo del alcance (portal entero o una inmobiliaria),
 * y recorren TODO el alcance: las guarda 5 minutos por alcance en memoria del proceso (son
 * opciones de filtro; un cambio aparece como mucho 5 minutos después). El listado y el total sí
 * se calculan en cada consulta. Al vencer, se entregan las anteriores y se recalculan aparte.
 */

export type Facets = PublicPropertyPage['facets']

export const FACETS_TTL_MS = 5 * 60_000

const cache = createTtlCache<Facets>(1_000)

const sortText = (a: string[] | undefined) =>
  [...(a ?? [])].sort((x, y) => x.localeCompare(y, 'es'))

async function queryFacets(tx: Tx, base: SQL): Promise<Facets> {
  const [facets, amenities] = await Promise.all([
    tx
      .select({
        cities: sql<
          string[]
        >`coalesce(array_agg(distinct ${pcp.city}) filter (where ${pcp.city} <> ''), '{}')`,
        zones: sql<
          string[]
        >`coalesce(array_agg(distinct ${pcp.zone}) filter (where ${pcp.zone} is not null and ${pcp.zone} <> ''), '{}')`,
        strata: sql<
          number[]
        >`coalesce(array_agg(distinct ${pcp.stratum}::int) filter (where ${pcp.stratum} is not null), '{}')`,
        types: sql<string[]>`coalesce(array_agg(distinct ${pcp.propertyType}), '{}')`,
      })
      .from(pcp)
      .where(base),
    tx.execute<{ a: string }>(
      sql`select distinct a from ${pcp}, unnest(${pcp.amenities}) as a where ${base} and a <> ''`,
    ),
  ])
  const f = facets[0]
  return {
    cities: sortText(f?.cities),
    zones: sortText(f?.zones),
    strata: [...(f?.strata ?? [])].sort((a, b) => a - b),
    amenities: sortText(Array.from(amenities, (r) => r.a)),
    propertyTypes: sortText(f?.types) as PropertyType[],
  }
}

/**
 * Facetas de `base` (alcance + publicables), cacheadas por `key` (p. ej. `portal`, `t:<id>`).
 * Con caché: al vencer se sirven las anteriores mientras se recalculan en segundo plano, en su
 * propia transacción de app_public (ninguna petición espera el recorrido completo).
 */
export function facetsFor(
  tx: Tx,
  appDb: Db,
  base: SQL,
  key: string,
  ttlMs = FACETS_TTL_MS,
): Promise<Facets> {
  if (ttlMs <= 0) return queryFacets(tx, base)
  return cache.get(key, ttlMs, () => withPublicCatalog(appDb, (own) => queryFacets(own, base)), {
    staleWhileRevalidate: true,
  })
}

/** Solo pruebas: vacía la caché. */
export function clearFacetsCache() {
  cache.clear()
}
