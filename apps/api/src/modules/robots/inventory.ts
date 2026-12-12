import {
  type OperationType,
  type PropertyType,
  publicSettingsSchema,
} from '@inmobiliaria/contracts'
import { and, desc, inArray } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp, publicCatalogTenants } from '../../db/schema'
import { publicMediaByUrl, publishable, publishablePropertyFilter } from '../public/service'

/*
 * Inventario PÚBLICO para robots, sitemap, llms.txt, páginas de búsqueda indexables e IndexNow
 *. Solo lo que ya muestra el portal: vistas `public_catalog_*` con el rol
 * `app_public`, catálogos activos y propiedades publicables. Nunca correos ni teléfonos privados,
 * ids de tenant fuera de este módulo, direcciones ni coordenadas. Las fotos son las mismas que
 * muestra la ficha (aprobadas y procesadas: `publishable`). Precio solo si la inmobiliaria lo
 * publica (`show_prices`, SEC-11).
 */

type Deps = Pick<AppDeps, 'dbs' | 'env' | 'storage'>

/** Límite del protocolo de sitemaps por archivo. */
export const SITEMAP_MAX_URLS = 50_000

export interface InventoryItem {
  id: string
  title: string
  propertyType: PropertyType
  operationType: OperationType
  isForSale: boolean
  isForRent: boolean
  city: string
  zone: string | null
  /** Venta (o canon si solo se arrienda); null si la inmobiliaria oculta sus precios. */
  price: number | null
  currency: string
  area: number | null
  images: string[]
  updatedAt: Date
}

export interface CatalogEntry {
  slug: string
  name: string
  /** Del más reciente al más antiguo (`updatedAt`). */
  properties: InventoryItem[]
}

const num = (v: string | null) => (v === null ? null : Number(v))

export async function loadPublicCatalogs(deps: Deps): Promise<CatalogEntry[]> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const tenants = await tx
      .select({
        id: publicCatalogTenants.id,
        slug: publicCatalogTenants.slug,
        name: publicCatalogTenants.name,
        publicSettings: publicCatalogTenants.publicSettings,
      })
      .from(publicCatalogTenants)
    const enabled = tenants.flatMap((t) => {
      const settings = publicSettingsSchema.safeParse(t.publicSettings ?? {})
      return settings.success && settings.data.catalog_enabled
        ? [{ ...t, showPrices: settings.data.show_prices }]
        : []
    })
    if (enabled.length === 0) return []
    const rows = await tx
      .select({
        id: pcp.id,
        tenantId: pcp.tenantId,
        title: pcp.title,
        propertyType: pcp.propertyType,
        operationType: pcp.operationType,
        isForSale: pcp.isForSale,
        isForRent: pcp.isForRent,
        city: pcp.city,
        zone: pcp.zone,
        price: pcp.price,
        rentPrice: pcp.rentPrice,
        currency: pcp.currency,
        totalArea: pcp.totalArea,
        builtArea: pcp.builtArea,
        images: pcp.images,
        updatedAt: pcp.updatedAt,
      })
      .from(pcp)
      .where(
        and(
          inArray(
            pcp.tenantId,
            enabled.map((t) => t.id),
          ),
          publishablePropertyFilter,
        ),
      )
      .orderBy(desc(pcp.updatedAt))
      .limit(SITEMAP_MAX_URLS)
    const media = await publicMediaByUrl(
      tx,
      deps,
      [...new Set(rows.map((r) => r.tenantId))],
      rows.flatMap((r) => r.images),
    )
    return enabled
      .map((t) => ({
        slug: t.slug,
        name: t.name,
        properties: rows
          .filter((r) => r.tenantId === t.id)
          .map((r): InventoryItem => {
            const rentOnly = r.operationType === 'rent' || (r.isForRent && !r.isForSale)
            const amount = rentOnly ? (num(r.rentPrice) ?? num(r.price)) : num(r.price)
            return {
              id: r.id,
              title: r.title,
              propertyType: r.propertyType as PropertyType,
              operationType: r.operationType as OperationType,
              isForSale: r.isForSale,
              isForRent: r.isForRent,
              city: r.city.trim(),
              zone: r.zone?.trim() || null,
              price: t.showPrices && amount !== null && amount > 0 ? amount : null,
              currency: r.currency,
              area: num(r.builtArea) ?? num(r.totalArea),
              images: publishable(r.images, media),
              updatedAt: r.updatedAt,
            }
          }),
      }))
      .filter((t) => t.properties.length > 0)
      .sort((a, b) => a.slug.localeCompare(b.slug))
  })
}

/** Todos los inmuebles publicados (del más reciente al más antiguo) con su catálogo. */
export function allItems(catalogs: readonly CatalogEntry[]) {
  return catalogs
    .flatMap((c) => c.properties.map((p) => ({ ...p, slug: c.slug, tenantName: c.name })))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
}

/** URL pública de la ficha (la misma con la que se comparte). */
export const propertyPath = (slug: string, id: string) =>
  `/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`

/** Caché en memoria de los catálogos públicos (una sola consulta concurrente). */
export function createCatalogCache(
  deps: Deps,
  onError: (err: unknown) => void,
  ttlMs: number,
): () => Promise<CatalogEntry[]> {
  let cached: { data: CatalogEntry[]; at: number } | null = null
  let inflight: Promise<CatalogEntry[]> | null = null
  return async function get(): Promise<CatalogEntry[]> {
    if (cached && Date.now() - cached.at < ttlMs) return cached.data
    inflight ??= loadPublicCatalogs(deps)
      .then((data) => {
        cached = { data, at: Date.now() }
        return data
      })
      .catch((err: unknown) => {
        onError(err)
        if (cached) return cached.data
        throw err
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }
}
