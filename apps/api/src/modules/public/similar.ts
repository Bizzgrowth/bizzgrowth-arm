import {
  ok,
  type PortalTenant,
  PUBLIC_SIMILAR_LIMIT,
  PUBLIC_SIMILAR_PRICE_MARGIN,
  type PublicSimilar,
  publicSimilarParamSchema,
} from '@inmobiliaria/contracts'
import { type AnyColumn, and, asc, desc, eq, ne, or, type SQL, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import type { Tx } from '../../db/client'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp } from '../../db/schema'
import { errors } from '../../lib/errors'
import { validate } from '../../middleware/validate'
import {
  availablePropertyFilter,
  findTenant,
  type PublicDeps,
  publishablePropertyFilter,
  type TenantRow,
  toListItems,
  toPublicTenant,
} from './service'

/*
 * "Inmuebles similares" de la ficha pública. Solo la MISMA inmobiliaria (la ficha es su
 * página), sin el propio y con el mismo filtro de publicables que el catálogo (vista
 * `public_catalog_properties`: activos y aprobados; inmobiliaria con catálogo habilitado;
 * título, precio y foto). Rol `app_public`, transacción READ ONLY (`withPublicCatalog`).
 *
 * Parecido = puntaje con pesos en potencias de 2 (cada criterio pesa más que todos los
 * siguientes juntos): operación 32 · tipo 16 · ciudad 8 · zona (en la misma ciudad) 4 ·
 * precio ±30 % 2 · habitaciones ±1 1. Sin filtro duro: si no hay 6 que cumplan todo, el orden
 * mismo completa con los más cercanos. Desempate: precio más cercano (si se muestran), destacado,
 * más reciente, id. Con `show_prices = false` (SEC-11) el precio no entra ni en el puntaje ni en
 * el desempate: el orden no puede revelar el precio oculto.
 *
 * Consulta (UNA sentencia): los ids se eligen sobre la vista solo con columnas escalares (las
 * fotos de la vista, una subconsulta por foto, no se calculan para los descartados) y las filas
 * completas se leen después con `id IN (…)` ("deferred join" ). Los ids salen de dos
 * tramos: el estricto (misma operación, tipo y ciudad) y, solo si no llega a 6, el resto.
 * Medido en la base de carga (inmobiliaria de 37 000 publicables, rol app_public, jit off):
 * ≈ 30 ms con tramo estricto lleno; ≈ 145 ms en el peor caso (tramo vacío: se puntúa todo).
 */

/** Lo que hace falta del inmueble de referencia para puntuar. */
type Reference = Pick<
  typeof pcp.$inferSelect,
  | 'id'
  | 'operationType'
  | 'isForSale'
  | 'isForRent'
  | 'propertyType'
  | 'city'
  | 'zone'
  | 'price'
  | 'rentPrice'
  | 'bedrooms'
>

const WEIGHTS = { operation: 32, type: 16, city: 8, zone: 4, price: 2, bedrooms: 1 } as const

const offersSale = or(eq(pcp.operationType, 'sale'), eq(pcp.isForSale, true)) as SQL
const offersRent = or(eq(pcp.operationType, 'rent'), eq(pcp.isForRent, true)) as SQL
const norm = (col: SQL | AnyColumn) => sql`lower(btrim(coalesce(${col}, '')))`

/** Solo arriendo → el canon; venta (o ambas) → el precio de venta. */
function priceBasis(ref: Reference): { column: SQL; value: number } {
  const rentOnly = !(ref.operationType === 'sale' || ref.isForSale)
  if (rentOnly) {
    return {
      column: sql`coalesce(${pcp.rentPrice}, ${pcp.price})`,
      value: Number(ref.rentPrice ?? ref.price),
    }
  }
  return { column: sql`${pcp.price}`, value: Number(ref.price) }
}

const points = (cond: SQL, weight: number) =>
  sql`(case when coalesce(${cond}, false) then ${sql.raw(String(weight))} else 0 end)`

/**
 * Orden por parecido con `ref` (puntaje y desempates, ver comentario del módulo) y el tramo
 * `strict`: misma operación, tipo y ciudad (≥ 56 puntos). Todo lo de fuera suma ≤ 51, así que si
 * el tramo tiene 6 los similares salen solo de él.
 */
export function similarity(ref: Reference, showPrices: boolean): { order: SQL[]; strict: SQL } {
  const refSale = ref.operationType === 'sale' || ref.isForSale
  const refRent = ref.operationType === 'rent' || ref.isForRent
  const operation =
    or(refSale ? offersSale : undefined, refRent ? offersRent : undefined) ?? sql`false`
  const sameType = sql`${pcp.propertyType} = ${ref.propertyType}`
  const sameCity = sql`${norm(pcp.city)} = ${norm(sql`${ref.city}`)}`
  const terms: SQL[] = [
    points(operation, WEIGHTS.operation),
    points(sameType, WEIGHTS.type),
    points(sameCity, WEIGHTS.city),
  ]
  if (ref.zone?.trim()) {
    terms.push(
      points(sql`${sameCity} and ${norm(pcp.zone)} = ${norm(sql`${ref.zone}`)}`, WEIGHTS.zone),
    )
  }
  const basis = priceBasis(ref)
  const withPrice = showPrices && Number.isFinite(basis.value) && basis.value > 0
  if (withPrice) {
    const low = basis.value * (1 - PUBLIC_SIMILAR_PRICE_MARGIN)
    const high = basis.value * (1 + PUBLIC_SIMILAR_PRICE_MARGIN)
    terms.push(
      points(sql`${basis.column} between ${low}::numeric and ${high}::numeric`, WEIGHTS.price),
    )
  }
  if (ref.bedrooms !== null) {
    terms.push(
      points(
        sql`${pcp.bedrooms} between ${ref.bedrooms - 1} and ${ref.bedrooms + 1}`,
        WEIGHTS.bedrooms,
      ),
    )
  }
  const score = sql`(${sql.join(terms, sql` + `)})`
  const order = [
    sql`${score} desc`,
    ...(withPrice ? [sql`abs(${basis.column} - ${basis.value}::numeric) asc nulls last`] : []),
    desc(pcp.isFeatured),
    desc(pcp.createdAt),
    asc(pcp.id),
  ]
  return { order, strict: sql`coalesce(${operation} and ${sameType} and ${sameCity}, false)` }
}

async function findReference(tx: Tx, tenantId: string, id: string): Promise<Reference | null> {
  const [ref] = await tx
    .select({
      id: pcp.id,
      operationType: pcp.operationType,
      isForSale: pcp.isForSale,
      isForRent: pcp.isForRent,
      propertyType: pcp.propertyType,
      city: pcp.city,
      zone: pcp.zone,
      price: pcp.price,
      rentPrice: pcp.rentPrice,
      bedrooms: pcp.bedrooms,
    })
    .from(pcp)
    .where(and(eq(pcp.tenantId, tenantId), eq(pcp.id, id)))
    .limit(1)
  return ref ?? null
}

const portalTenantOf = (t: TenantRow): PortalTenant => {
  const { publicSettings: _s, ...rest } = toPublicTenant(t)
  return {
    ...rest,
    showPrices: t.publicSettings.show_prices,
    whatsappMessage: t.publicSettings.whatsapp_message,
  }
}

export async function similarProperties(
  deps: PublicDeps,
  slug: string,
  id: string,
): Promise<PublicSimilar> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const tenant = await findTenant(tx, slug)
    // Mismo 404 que la ficha (SEC-45): catálogo oculto, inmueble ajeno, inactivo o inexistente.
    if (!tenant) throw errors.notFound('Propiedad')
    const ref = await findReference(tx, tenant.id, id)
    if (!ref) throw errors.notFound('Propiedad')
    const showPrices = tenant.publicSettings.show_prices
    const { order, strict } = similarity(ref, showPrices)
    // los similares son alternativas disponibles: sin las reservadas.
    const scope = and(
      eq(pcp.tenantId, tenant.id),
      ne(pcp.id, ref.id),
      publishablePropertyFilter,
      availablePropertyFilter,
    )
    const best = (cond: SQL) =>
      tx
        .select({ id: pcp.id })
        .from(pcp)
        .where(and(scope, cond))
        .orderBy(...order)
        .limit(PUBLIC_SIMILAR_LIMIT)
    // Dos tramos en UNA sentencia: el `limit` exterior deja de leer en cuanto el tramo estricto
    // da 6 (el segundo, que recorre todo el catálogo de la inmobiliaria, ni se ejecuta). El tipo
    // repetido fuera de `strict` deja usar `idx_properties_compound` (tenant, estado, tipo).
    const strictBranch = best(and(eq(pcp.propertyType, ref.propertyType), strict) as SQL)
    const restBranch = best(sql`not ${strict}`)
    const ids = sql`select s.id from ((${strictBranch}) union all (${restBranch})) s limit ${PUBLIC_SIMILAR_LIMIT}`
    const rows = await tx
      .select()
      .from(pcp)
      .where(sql`${pcp.id} in (${ids})`)
      .orderBy(...order)
    const items = await toListItems(tx, deps, rows, new Map([[tenant.id, showPrices]]))
    const card = portalTenantOf(tenant)
    return { items: items.map(({ tenantId: _t, ...item }) => ({ ...item, tenant: card })) }
  })
}

/** `GET /public/catalog/:slug/properties/:id/similar` (se monta en `publicCatalogRoutes`). */
export function publicSimilarRoutes(deps: PublicDeps, cacheControl: string) {
  const r = new Hono<AppEnv>()
  r.get('/:slug/properties/:id/similar', validate('param', publicSimilarParamSchema), async (c) => {
    const { slug, id } = c.req.valid('param')
    const data = await similarProperties(deps, slug, id)
    c.header('Cache-Control', cacheControl)
    return c.json(ok(data))
  })
  return r
}
