import {
  type LocationPrecision,
  type OperationType,
  type PropertyType,
  type PublicMedia,
  type PublicProperty,
  type PublicPropertyPage,
  type PublicPropertyQuery,
  type PublicSettings,
  type PublicTenant,
  publicContactOf,
  publicSettingsSchema,
} from '@inmobiliaria/contracts'
import {
  type AnyColumn,
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { matchesSearch, searchColumn } from '../../db/ops/text-search'
import {
  publicCatalogProperties as pcp,
  propertyMedia,
  publicCatalogTenants,
} from '../../db/schema'
import { errors } from '../../lib/errors'
import { publicCoordinates } from '../geo/geometry'
import { num } from '../properties/mappers'
import { escapeLike } from '../properties/repo'
import { galleryThumbsOf } from '../property-media/card-photos'
import { toVariants } from '../property-media/mappers'
import { facetsFor } from './facets'

/*
 * Catálogo público (sin sesión). Lee SOLO las vistas `public_catalog_*` con el rol `app_public`
 * (`withPublicCatalog`, transacción READ ONLY): columnas públicas, propiedades activas o
 * reservadas (con su cinta, sin formularios de contacto), sin
 * settings/bot_prompt/plan/credenciales/dueños/correos (v1 hacía `select *` con anon).
 * El contador de vistas (P-1) es la única escritura: va como sistema y con límite por IP.
 */

export type PublicDeps = Pick<AppDeps, 'dbs' | 'data' | 'storage' | 'env'>

/** URL de una versión generada por el procesamiento (`…/properties/<uuid>/image.webp|video.mp4`). */
export const PROCESSED_URL_RE = /\/properties\/[0-9a-f-]{36}\/(?:image\.webp|video\.mp4)$/i

/**
 * Metadatos públicos de las URLs dadas (app_public solo ve filas `ready` y columnas públicas).
 */
export async function publicMediaByUrl(
  tx: Tx,
  deps: Pick<PublicDeps, 'storage'>,
  tenantId: string | readonly string[],
  urls: string[],
): Promise<Map<string, PublicMedia>> {
  const unique = [...new Set(urls)]
  if (unique.length === 0) return new Map()
  const rows = await tx
    .select({
      kind: propertyMedia.kind,
      url: propertyMedia.url,
      thumbKey: propertyMedia.thumbKey,
      posterKey: propertyMedia.posterKey,
      variants: propertyMedia.variants,
      hlsKey: propertyMedia.hlsKey,
      width: propertyMedia.width,
      height: propertyMedia.height,
      durationMs: propertyMedia.durationMs,
      aiEdited: propertyMedia.aiEdited,
    })
    .from(propertyMedia)
    .where(
      and(
        typeof tenantId === 'string'
          ? eq(propertyMedia.tenantId, tenantId)
          : inArray(propertyMedia.tenantId, [...tenantId]),
        eq(propertyMedia.status, 'ready'),
        inArray(propertyMedia.url, unique),
      ),
    )
  const urlOf = (k: string | null) => (k ? deps.storage.urlFor(k) : null)
  return new Map(
    rows.map((r) => [
      r.url,
      {
        kind: r.kind === 'video' ? 'video' : 'image',
        url: r.url,
        thumbUrl: urlOf(r.thumbKey),
        posterUrl: urlOf(r.posterKey),
        variants: toVariants(r.variants, deps.storage),
        hlsUrl: urlOf(r.hlsKey),
        width: r.width,
        height: r.height,
        durationMs: r.durationMs,
        ...(r.aiEdited ? { aiEdited: true } : {}),
      },
    ]),
  )
}

/** Solo lo publicable: archivos procesados listos o URLs heredadas/externas. */
export const publishable = (urls: string[], media: Map<string, PublicMedia>) =>
  urls.filter((u) => media.has(u) || !PROCESSED_URL_RE.test(u))

const NOT_FOUND_TENANT = 'Catálogo'
const NOT_FOUND_PROPERTY = 'Propiedad'

export interface TenantRow {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  publicSettings: PublicSettings
  contactPhone: string | null
}

export function parseSettings(raw: unknown): PublicSettings {
  const r = publicSettingsSchema.safeParse(raw ?? {})
  return r.success ? r.data : publicSettingsSchema.parse({})
}

export async function findTenant(tx: Tx, slug: string): Promise<TenantRow | null> {
  const [row] = await tx
    .select()
    .from(publicCatalogTenants)
    .where(eq(publicCatalogTenants.slug, slug))
    .limit(1)
  if (!row) return null
  const publicSettings = parseSettings(row.publicSettings)
  if (!publicSettings.catalog_enabled) return null
  return { ...row, publicSettings }
}

/**
 * Propiedad publicable: activa (la vista), con título, precio o canon > 0 e imágenes (v1).
 * "tiene imágenes publicables" = `has_public_image` (lo mantienen triggers, migración 0222)
 * en vez de `cardinality(images) > 0`, que recalculaba las fotos de cada fila del catálogo.
 */
const complete = and(
  sql`btrim(${pcp.title}) <> ''`,
  or(sql`${pcp.price} > 0`, sql`coalesce(${pcp.rentPrice}, 0) > 0`),
  sql`${pcp.hasPublicImage}`,
) as SQL

function ilikeUnaccent(column: AnyColumn | SQL, text: string): SQL {
  const pattern = `%${escapeLike(text.toLowerCase())}%`
  return sql`public.unaccent('public.unaccent'::regdictionary, lower(coalesce(${column}, ''))) ilike public.unaccent('public.unaccent'::regdictionary, ${pattern})`
}

/** Condiciones de búsqueda sobre scope (una inmobiliaria o todas las del portal). */
export function filters(scope: SQL, q: PublicPropertyQuery): SQL {
  const conds: (SQL | undefined)[] = [scope, complete]
  if (q.operationType === 'sale')
    conds.push(or(eq(pcp.operationType, 'sale'), eq(pcp.isForSale, true)))
  if (q.operationType === 'rent')
    conds.push(or(eq(pcp.operationType, 'rent'), eq(pcp.isForRent, true)))
  if (q.propertyType) conds.push(eq(pcp.propertyType, q.propertyType))
  if (q.city) conds.push(ilikeUnaccent(pcp.city, q.city))
  if (q.zone) conds.push(ilikeUnaccent(pcp.zone, q.zone))
  if (q.stratum !== undefined) conds.push(eq(pcp.stratum, q.stratum))
  if (q.bedroomsMin !== undefined) conds.push(gte(pcp.bedrooms, q.bedroomsMin))
  if (q.bathroomsMin !== undefined) conds.push(sql`${pcp.bathrooms} >= ${q.bathroomsMin}`)
  if (q.parkingMin !== undefined) conds.push(gte(pcp.parkingSpots, q.parkingMin))
  const priceCol = priceColumn(q.operationType)
  if (q.priceMin !== undefined) conds.push(sql`${priceCol} >= ${q.priceMin}`)
  if (q.priceMax !== undefined) conds.push(sql`${priceCol} <= ${q.priceMax}`)
  const area = sql`coalesce(${pcp.builtArea}, ${pcp.totalArea})`
  if (q.areaMin !== undefined) conds.push(sql`${area} >= ${q.areaMin}`)
  if (q.areaMax !== undefined) conds.push(sql`${area} <= ${q.areaMax}`)
  if (q.amenities?.length) {
    conds.push(
      sql`${pcp.amenities} @> ${sql`array[${sql.join(
        q.amenities.map((a) => sql`${a}`),
        sql`, `,
      )}]::text[]`}`,
    )
  }
  if (q.search) {
    // Título, descripción, zona, ciudad y código ya normalizados (`search_text`, columna
    // generada que la vista expone); la dirección NO: puede ser privada.
    conds.push(matchesSearch([searchColumn(pcp)], q.search))
  }
  return and(...conds.filter((c): c is SQL => c !== undefined)) as SQL
}

/**
 * SEC-11: ¿la inmobiliaria del inmueble muestra sus precios? (`show_prices`, por defecto sí). Si
 * no, el precio no sale en la respuesta y tampoco cuenta para filtrar ni ordenar: si contara,
 * pedir `priceMax` o `sort=price_*` repetidas veces revelaría el precio oculto (oráculo).
 */
export const pricesShown = sql`coalesce((select (t.public_settings ->> 'show_prices')::boolean from ${publicCatalogTenants} t where t.id = ${pcp.tenantId}), true)`

/** En arriendo el precio relevante es el canon. Nulo si la inmobiliaria oculta los precios. */
export function priceColumn(op: OperationType | undefined): SQL {
  const price = op === 'rent' ? sql`coalesce(${pcp.rentPrice}, ${pcp.price})` : sql`${pcp.price}`
  return sql`(case when ${pricesShown} then ${price} end)`
}

export type PcpRow = typeof pcp.$inferSelect

/** Orden del listado (`featured` = destacadas primero y luego recientes). */
export function sortOrder(q: Pick<PublicPropertyQuery, 'sort' | 'operationType'>) {
  const price = priceColumn(q.operationType)
  // Los de precio oculto (nulo) van al final en ambos sentidos, en un orden que no lo revela.
  if (q.sort === 'price_asc') return [sql`${price} asc nulls last`, asc(pcp.id)]
  if (q.sort === 'price_desc') return [sql`${price} desc nulls last`, desc(pcp.id)]
  if (q.sort === 'recent') return [desc(pcp.createdAt), desc(pcp.id)]
  if (q.sort === 'area_desc') {
    return [sql`coalesce(${pcp.builtArea}, ${pcp.totalArea}) desc nulls last`, desc(pcp.id)]
  }
  return [desc(pcp.isFeatured), desc(pcp.createdAt), desc(pcp.id)]
}

/**
 * Fila de la vista → contrato público. `showPrices = false` (SEC-11): sin precio, canon ni
 * administración (la web muestra "Precio a consultar").
 */
export function toPublicProperty(r: PcpRow, showPrices: boolean): PublicProperty {
  // Con ubicación aproximada NUNCA sale el punto exacto (tampoco en SEO/JSON-LD).
  const locationPrecision = r.locationPrecision as LocationPrecision
  const coords = publicCoordinates(num(r.latitude), num(r.longitude), locationPrecision, r.id)
  return {
    id: r.id,
    propertyCode: r.propertyCode,
    title: r.title,
    description: r.description,
    propertyType: r.propertyType as PropertyType,
    operationType: r.operationType as OperationType,
    isForSale: r.isForSale,
    isForRent: r.isForRent,
    price: showPrices ? Number(r.price) : null,
    rentPrice: showPrices ? num(r.rentPrice) : null,
    adminFee: showPrices ? num(r.adminFee) : null,
    currency: r.currency,
    city: r.city,
    state: r.state,
    zone: r.zone,
    // Dirección solo con ubicación exacta; aproximada = nunca sale (ni en la ficha ni en SEO).
    address: locationPrecision === 'exact' && r.address?.trim() ? r.address.trim() : null,
    latitude: coords.latitude,
    longitude: coords.longitude,
    locationPrecision,
    bedrooms: r.bedrooms,
    bathrooms: num(r.bathrooms),
    parkingSpots: r.parkingSpots,
    storageRooms: r.storageRooms,
    totalArea: num(r.totalArea),
    builtArea: num(r.builtArea),
    stratum: r.stratum,
    yearBuilt: r.yearBuilt,
    amenities: r.amenities,
    images: r.images,
    videos: r.videos,
    media: [],
    isFeatured: r.isFeatured,
    reserved: r.status === 'reserved',
    updatedAt: r.updatedAt.toISOString(),
  }
}

export function toPublicTenant(t: TenantRow): PublicTenant {
  return {
    name: t.name,
    slug: t.slug,
    logoUrl: t.logoUrl,
    publicSettings: t.publicSettings,
    contactPhone: t.contactPhone,
    contactChannel: publicContactOf(t.publicSettings)?.channel ?? null,
  }
}

export async function getTenant(deps: PublicDeps, slug: string): Promise<TenantRow> {
  const t = await withPublicCatalog(deps.dbs.app, (tx) => findTenant(tx, slug))
  if (!t) throw errors.notFound(NOT_FOUND_TENANT)
  return t
}

/** Página de resultados sobre `scope` (una inmobiliaria o el portal). Ítems con su tenant. */
export async function queryPage(
  tx: Tx,
  deps: PublicDeps,
  scope: SQL,
  q: PublicPropertyQuery,
  /** Clave del alcance para la caché de facetas (`portal`, `t:<tenant>`). */
  facetsKey: string,
): Promise<
  Omit<PublicPropertyPage, 'items'> & { items: (PublicListRow & { tenantId: string })[] }
> {
  const where = filters(scope, q)
  const base = and(scope, complete) as SQL
  // ("deferred join"): la página se resuelve solo con ids; las fotos de la vista (una
  // subconsulta por foto) se calculan para las filas devueltas, no para las que salta el OFFSET.
  const pageIds = tx
    .select({ id: pcp.id })
    .from(pcp)
    .where(where)
    .orderBy(...sortOrder(q))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  const searched = q.search ? await searchedPage(tx, where, q) : null
  const [rows, total, facets] = await Promise.all([
    tx
      .select()
      .from(pcp)
      .where(inArray(pcp.id, searched ? searched.ids : pageIds))
      .orderBy(...sortOrder(q)),
    searched?.total ??
      tx
        .select({ n: count() })
        .from(pcp)
        .where(where)
        .then((r) => r[0]?.n ?? 0),
    facetsFor(tx, deps.dbs.app, base, facetsKey, deps.env.PUBLIC_FACETS_CACHE_SECONDS * 1000),
  ])
  return {
    items: await toListItems(tx, deps, rows),
    total,
    page: q.page,
    pageSize: q.pageSize,
    totalPages: Math.ceil(total / q.pageSize),
    facets,
  }
}

export type PublicListRow = PublicPropertyPage['items'][number]

/**
 * Filas de la vista → ítems de tarjeta con su tenant: solo fotos publicables, miniatura y
 * versiones de la portada y fotos 2.ª–6.ª livianas, con UNA consulta de multimedia para
 * todas. `shown` = `show_prices` por tenant si quien llama ya lo conoce (SEC-11).
 */
export async function toListItems(
  tx: Tx,
  deps: PublicDeps,
  rows: PcpRow[],
  shown?: Map<string, boolean>,
): Promise<(PublicListRow & { tenantId: string })[]> {
  const tenantIds = [...new Set(rows.map((r) => r.tenantId))]
  const [media, prices] = await Promise.all([
    publicMediaByUrl(
      tx,
      deps,
      tenantIds,
      rows.flatMap((r) => r.images),
    ),
    shown ?? showPricesByTenant(tx, tenantIds),
  ])
  return rows.map((r) => {
    const {
      description: _d,
      videos: _v,
      media: _m,
      address: _a,
      ...rest
    } = toPublicProperty(r, prices.get(r.tenantId) ?? false)
    const images = publishable(rest.images, media)
    return {
      ...rest,
      tenantId: r.tenantId,
      images,
      coverThumbUrl: (images[0] && media.get(images[0])?.thumbUrl) ?? null,
      coverVariants: (images[0] && media.get(images[0])?.variants) || [],
      // Fotos 2.ª–6.ª livianas (mismo mapa de multimedia: sin consultas extra).
      galleryThumbs: galleryThumbsOf(images, media),
    }
  })
}

/**
 * Con búsqueda de texto, ids de la página y total en UNA pasada (`count(*) over ()`): las
 * coincidencias se leen una vez y se ordenan en memoria. Sin esto, con un texto raro o sin
 * resultados el planificador recorría el índice del orden visitando la tabla fila por fila (≈2 s
 * con 223 000 publicables): no puede saber cuántas filas coinciden con el patrón.
 */
async function searchedPage(
  tx: Tx,
  where: SQL,
  q: PublicPropertyQuery,
): Promise<{ ids: string[]; total: number }> {
  // El planificador no sabe cuántas filas coinciden (el patrón sale de un initplan) y supone
  // pocas: elegía un nested loop con `tenants` (JOIN de la vista) que evalúa su política POR
  // FILA (≈1 s con 89 000 coincidencias). Solo en esta consulta: hash join (una vez por tenant).
  await tx.execute(sql`set local enable_nestloop = off`)
  const rows = await tx
    .select({ id: pcp.id, total: sql<number>`count(*) over ()`.mapWith(Number) })
    .from(pcp)
    .where(where)
    .orderBy(...sortOrder(q))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  await tx.execute(sql`set local enable_nestloop to default`)
  if (rows[0]) return { ids: rows.map((r) => r.id), total: rows[0].total }
  if (q.page === 1) return { ids: [], total: 0 }
  // Página fuera de rango: no hay filas que traigan el total.
  const [c] = await tx.select({ n: count() }).from(pcp).where(where)
  return { ids: [], total: c?.n ?? 0 }
}

/** `show_prices` de cada inmobiliaria (SEC-11). Desconocida = oculta (falla cerrada). */
export async function showPricesByTenant(
  tx: Tx,
  tenantIds: readonly string[],
): Promise<Map<string, boolean>> {
  if (tenantIds.length === 0) return new Map()
  const rows = await tx
    .select({ id: publicCatalogTenants.id, publicSettings: publicCatalogTenants.publicSettings })
    .from(publicCatalogTenants)
    .where(inArray(publicCatalogTenants.id, [...tenantIds]))
  return new Map(rows.map((t) => [t.id, parseSettings(t.publicSettings).show_prices]))
}

export async function listProperties(
  deps: PublicDeps,
  slug: string,
  q: PublicPropertyQuery,
): Promise<PublicPropertyPage> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const tenant = await findTenant(tx, slug)
    if (!tenant) throw errors.notFound(NOT_FOUND_TENANT)
    const page = await queryPage(tx, deps, eq(pcp.tenantId, tenant.id), q, `t:${tenant.id}`)
    return { ...page, items: page.items.map(({ tenantId: _t, ...item }) => item) }
  })
}
export async function getProperty(
  deps: PublicDeps,
  slug: string,
  id: string,
): Promise<{ tenant: TenantRow; property: PublicProperty; postedAt: string }> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const tenant = await findTenant(tx, slug)
    // SEC-45: catálogo inexistente o desactivado = el MISMO 404 que una propiedad que no existe.
    if (!tenant) throw errors.notFound(NOT_FOUND_PROPERTY)
    const [row] = await tx
      .select()
      .from(pcp)
      .where(and(eq(pcp.tenantId, tenant.id), eq(pcp.id, id)))
      .limit(1)
    if (!row) throw errors.notFound(NOT_FOUND_PROPERTY)
    const property = toPublicProperty(row, tenant.publicSettings.show_prices)
    const media = await publicMediaByUrl(tx, deps, tenant.id, [...row.images, ...row.videos])
    const images = publishable(property.images, media)
    const videos = publishable(property.videos, media)
    return {
      tenant,
      // fecha de publicación para el JSON-LD (`datePosted`); no viaja en el contrato.
      postedAt: row.createdAt.toISOString(),
      property: {
        ...property,
        images,
        videos,
        // «Foto editada con IA» solo si la inmobiliaria activó el aviso.
        media: [...images, ...videos].flatMap((u) => {
          const m = media.get(u)
          return m
            ? [tenant.publicSettings.ai_edited_notice ? m : { ...m, aiEdited: undefined }]
            : []
        }),
      },
    }
  })
}

/**
 * P-1: suma una vista a una propiedad VISIBLE (activa o reservada) del catálogo (habilitado) del slug. Como sistema
 * (app_public es de solo lectura), filtrando por slug + id + estado. 404 si no aplica.
 */
export async function registerView(deps: PublicDeps, slug: string, id: string): Promise<void> {
  const updated = await deps.data.withSystem(async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update public.properties p
         set view_count = p.view_count + 1, last_viewed_at = now()
        from public.tenants t
       where t.id = p.tenant_id and t.slug = ${slug} and p.id = ${id}
         and p.status in ('active', 'reserved')
         and coalesce((t.public_settings ->> 'catalog_enabled')::boolean, true)
      returning p.id`)
    return rows.length
  })
  if (!updated) throw errors.notFound(NOT_FOUND_PROPERTY)
}

/** Filtro de "propiedad publicable" (lo usa también el sitemap: modules/robots). */
export { complete as publishablePropertyFilter }

/**
 * la vista trae `active` y `reserved` (la reservada se ve con su cinta). Lo que se OFRECE
 * como disponible (Wasi, inmuebles similares, solicitudes de visita y «Me interesa») exige además
 * este filtro.
 */
export const availablePropertyFilter = eq(pcp.status, 'active')
