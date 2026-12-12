import {
  type LocationPrecision,
  PORTAL_HIGHLIGHTS_SIZE,
  PORTAL_MAP_LIMIT,
  type PortalCity,
  type PortalHighlights,
  type PortalMapPoint,
  type PortalPropertyPage,
  type PortalPropertyQuery,
  type PortalTenant,
  publicContactOf,
} from '@inmobiliaria/contracts'
import { and, count, desc, eq, inArray, isNotNull, or, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp, publicCatalogTenants as pct } from '../../db/schema'
import { errors } from '../../lib/errors'
import { publicCoordinates } from '../geo/geometry'
import { num } from '../properties/mappers'
import {
  filters,
  findTenant,
  type PublicDeps,
  parseSettings,
  publicMediaByUrl,
  publishable,
  queryPage,
  sortOrder,
} from './service'

/*
 * PORTAL público multi-inmobiliaria: todas las propiedades `active` y completas de las
 * inmobiliarias con catálogo habilitado. Mismas vistas `public_catalog_*`, mismo rol
 * `app_public` (READ ONLY) y mismos filtros que el catálogo por inmobiliaria: lo que deja de
 * estar activo desaparece en la siguiente consulta (la vista filtra `status = 'active'`).
 */

/** Candidatos a portada por ciudad en el inicio del portal (el primero publicable gana). */
const COVER_CANDIDATES = 5

/** Inmobiliarias con el catálogo público habilitado (`catalog_enabled` por defecto true). */
const catalogEnabled = sql`coalesce((${pct.publicSettings} ->> 'catalog_enabled')::boolean, true)`

export async function portalScope(tx: Tx, tenantSlug: string | undefined): Promise<SQL> {
  if (tenantSlug) {
    const tenant = await findTenant(tx, tenantSlug)
    if (!tenant) throw errors.notFound('Catálogo')
    return eq(pcp.tenantId, tenant.id)
  }
  return inArray(pcp.tenantId, tx.select({ id: pct.id }).from(pct).where(catalogEnabled))
}

async function tenantsById(tx: Tx, ids: string[]): Promise<Map<string, PortalTenant>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.select().from(pct).where(inArray(pct.id, ids))
  return new Map(
    rows.map((t) => [
      t.id,
      {
        name: t.name,
        slug: t.slug,
        logoUrl: t.logoUrl,
        contactPhone: t.contactPhone,
        contactChannel: publicContactOf(parseSettings(t.publicSettings))?.channel ?? null,
        showPrices: parseSettings(t.publicSettings).show_prices,
        whatsappMessage: parseSettings(t.publicSettings).whatsapp_message,
      },
    ]),
  )
}

/** Clave de la caché de facetas del alcance (portal entero o una inmobiliaria por su slug). */
const facetsKeyOf = (tenantSlug: string | undefined) => (tenantSlug ? `p:${tenantSlug}` : 'portal')

async function portalPage(
  tx: Tx,
  deps: PublicDeps,
  scope: SQL,
  q: PortalPropertyQuery,
  tenantSlug: string | undefined,
): Promise<PortalPropertyPage> {
  const page = await queryPage(tx, deps, scope, q, facetsKeyOf(tenantSlug))
  return { ...page, items: await withTenants(tx, page.items) }
}

/** Cada ítem con su inmobiliaria (sin `tenantId`); sin inmobiliaria publicada, fuera. */
export async function withTenants<T extends { tenantId: string }>(
  tx: Tx,
  items: T[],
): Promise<(Omit<T, 'tenantId'> & { tenant: PortalTenant })[]> {
  const tenants = await tenantsById(tx, [...new Set(items.map((i) => i.tenantId))])
  return items.flatMap(({ tenantId, ...item }) => {
    const tenant = tenants.get(tenantId)
    return tenant ? [{ ...item, tenant }] : []
  })
}

export async function listPortal(
  deps: PublicDeps,
  q: PortalPropertyQuery,
): Promise<PortalPropertyPage> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const scope = await portalScope(tx, q.tenant)
    return portalPage(tx, deps, scope, q, q.tenant)
  })
}

/**
 * Inicio curado (una petición): totales por operación, ciudades (conteo + portada real de su
 * inmueble más reciente/destacado), destacados y recién publicados. Mismo filtro de
 * publicables que el listado: lo que deja de estar activo sale en la siguiente consulta.
 */
export async function portalHighlights(
  deps: PublicDeps,
  tenantSlug: string | undefined,
): Promise<PortalHighlights> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const scope = await portalScope(tx, tenantSlug)
    const q = { sort: 'featured', page: 1, pageSize: PORTAL_HIGHLIGHTS_SIZE } as const
    const base = filters(scope, q)
    const forSale = or(eq(pcp.operationType, 'sale'), eq(pcp.isForSale, true))
    const forRent = or(eq(pcp.operationType, 'rent'), eq(pcp.isForRent, true))
    const [totals, cityCounts, featured, recent] = await Promise.all([
      tx
        .select({
          all: count(),
          sale: sql<number>`count(*) filter (where ${forSale})`.mapWith(Number),
          rent: sql<number>`count(*) filter (where ${forRent})`.mapWith(Number),
        })
        .from(pcp)
        .where(base),
      // primero SOLO el conteo por ciudad (agregado por hash). Antes la misma consulta
      // armaba también los candidatos a portada con `array_agg(… order by …)`, que obligaba a
      // ORDENAR todas las publicables (108 000 filas a escala 0,5: 3,4 s con el ordenamiento
      // en disco) en CADA visita al inicio; el conteo solo cuesta ≈ 0,35 s.
      tx
        .select({ city: pcp.city, count: count() })
        .from(pcp)
        .where(and(base, sql`btrim(${pcp.city}) <> ''`))
        .groupBy(pcp.city)
        .orderBy(desc(count()), pcp.city)
        .limit(PORTAL_HIGHLIGHTS_SIZE),
      portalPage(tx, deps, scope, q, tenantSlug),
      portalPage(tx, deps, scope, { ...q, sort: 'recent' }, tenantSlug),
    ])
    // Candidatos a portada de cada ciudad: los primeros COVER_CANDIDATES en el orden de
    // destacadas (mismo orden que antes), leídos por índice y con LIMIT.
    const perCity = await Promise.all(
      cityCounts.map((c) =>
        tx
          .select({
            id: pcp.id,
            tenantId: pcp.tenantId,
            cover: sql<string | null>`${pcp.images}[1]`,
          })
          .from(pcp)
          .where(and(base, eq(pcp.city, c.city)))
          .orderBy(desc(pcp.isFeatured), desc(pcp.createdAt), desc(pcp.id))
          .limit(COVER_CANDIDATES),
      ),
    )
    const cityRows = cityCounts.map((c, i) => ({ ...c, ids: (perCity[i] ?? []).map((r) => r.id) }))
    const candidates = perCity.flat()
    const byId = new Map(candidates.map((c) => [c.id, c]))
    const media = await publicMediaByUrl(
      tx,
      deps,
      [...new Set(candidates.map((c) => c.tenantId))],
      candidates.flatMap((c) => (c.cover ? [c.cover] : [])),
    )
    const cities: PortalCity[] = cityRows.map((c) => {
      const covers = c.ids.flatMap((id) => {
        const cover = byId.get(id)?.cover
        return cover ? [cover] : []
      })
      const cover = publishable(covers, media)[0] ?? null
      return {
        city: c.city,
        count: c.count,
        cover,
        coverVariants: (cover && media.get(cover)?.variants) || [],
      }
    })
    const t = totals[0]
    // Destacados: solo los marcados; si hay menos de 4, se completa con el orden por defecto.
    const marked = featured.items.filter((p) => p.isFeatured)
    return {
      totals: { all: t?.all ?? 0, sale: t?.sale ?? 0, rent: t?.rent ?? 0 },
      cities,
      featured: marked.length >= 4 ? marked : featured.items,
      recent: recent.items,
    }
  })
}

/**
 * ¿cuántas inmobiliarias tienen inmuebles publicados en el portal? Con UNA sola, su
 * catálogo `/p/:slug` muestra lo mismo que el portal `/`: su canonical apunta al portal y el
 * sitemap no lo lista (sin contenido duplicado indexable).
 */
export async function publishingCatalogCount(deps: PublicDeps): Promise<number> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const scope = await portalScope(tx, undefined)
    const q = { sort: 'featured', page: 1, pageSize: 1 } as const
    const [row] = await tx
      .select({ n: sql<number>`count(distinct ${pcp.tenantId})`.mapWith(Number) })
      .from(pcp)
      .where(filters(scope, q))
    return row?.n ?? 0
  })
}

/** Puntos del mapa (coordenadas PÚBLICAS; precio nulo si la inmobiliaria lo oculta). */
export async function portalMap(
  deps: PublicDeps,
  q: PortalPropertyQuery,
): Promise<PortalMapPoint[]> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const scope = await portalScope(tx, q.tenant)
    const rows = await tx
      .select({
        id: pcp.id,
        tenantId: pcp.tenantId,
        slug: pcp.tenantSlug,
        title: pcp.title,
        operationType: pcp.operationType,
        price: pcp.price,
        rentPrice: pcp.rentPrice,
        latitude: pcp.latitude,
        longitude: pcp.longitude,
        precision: pcp.locationPrecision,
      })
      .from(pcp)
      .where(and(filters(scope, q), isNotNull(pcp.latitude), isNotNull(pcp.longitude)))
      .orderBy(...sortOrder(q))
      .limit(PORTAL_MAP_LIMIT)
    const tenants = await tenantsById(tx, [...new Set(rows.map((r) => r.tenantId))])
    return rows.flatMap((r) => {
      const precision = r.precision as LocationPrecision
      const c = publicCoordinates(num(r.latitude), num(r.longitude), precision, r.id)
      if (c.latitude === null || c.longitude === null) return []
      const showPrices = tenants.get(r.tenantId)?.showPrices ?? false
      return [
        {
          id: r.id,
          slug: r.slug,
          title: r.title,
          operationType: r.operationType as PortalMapPoint['operationType'],
          price: showPrices ? Number(r.price) : null,
          rentPrice: showPrices ? num(r.rentPrice) : null,
          latitude: c.latitude,
          longitude: c.longitude,
          approximate: precision === 'approximate',
        },
      ]
    })
  })
}
