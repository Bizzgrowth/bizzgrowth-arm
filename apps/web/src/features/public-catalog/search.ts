/**
 * Filtros del catálogo público ↔ query string de `/p/$slug`. Validador SIN Zod ni imports de
 * contracts: `validateSearch` va en el bundle inicial del router.
 * Los nombres coinciden con `PublicPropertyQuery` de la API (salvo `q` → `search`).
 */

import { PORTAL_PROPERTY_TYPES } from '@/lib/property-types'

const OPERATIONS = ['sale', 'rent'] as const
// Derivados de contracts (lib/property-types.ts): un tipo nuevo no se queda fuera del portal.
const TYPES = PORTAL_PROPERTY_TYPES
const SORTS = ['featured', 'recent', 'price_asc', 'price_desc', 'area_desc'] as const
// Vuelve la vista Mapa (lista + mapa al lado) por pedido del usuario.
const VIEWS = ['cards', 'list', 'map'] as const
/** Página máxima del listado (= `PUBLIC_MAX_PAGE` de contracts). */
const MAX_PAGE = 1000

export type CatalogOperation = (typeof OPERATIONS)[number]
export type CatalogPropertyType = (typeof TYPES)[number]
export type CatalogSort = (typeof SORTS)[number]
export type CatalogView = (typeof VIEWS)[number]

export interface CatalogSearch {
  q?: string
  operationType?: CatalogOperation
  propertyType?: CatalogPropertyType
  city?: string
  zone?: string
  bedroomsMin?: number
  bathroomsMin?: number
  parkingMin?: number
  areaMin?: number
  areaMax?: number
  priceMin?: number
  priceMax?: number
  stratum?: number
  sort?: CatalogSort
  view?: CatalogView
  /** Página del listado (1 = sin la clave). */
  page?: number
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined

const text = (v: unknown, max = 100): string | undefined => {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined
  const s = String(v).trim().slice(0, max)
  return s ? s : undefined
}

const int = (v: unknown, min: number, max: number): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
  if (!Number.isFinite(n)) return undefined
  const r = Math.trunc(n)
  return r >= min && r <= max ? r : undefined
}

/** `validateSearch` de `/p/$slug/`: descarta valores desconocidos (nunca rompe la página). */
export function validateCatalogSearch(search: Record<string, unknown>): CatalogSearch {
  const out: CatalogSearch = {
    q: text(search.q),
    operationType: oneOf(OPERATIONS, search.operationType),
    propertyType: oneOf(TYPES, search.propertyType),
    city: text(search.city, 120),
    zone: text(search.zone, 120),
    bedroomsMin: int(search.bedroomsMin, 1, 10),
    bathroomsMin: int(search.bathroomsMin, 1, 10),
    parkingMin: int(search.parkingMin, 1, 10),
    areaMin: int(search.areaMin, 0, 1e7),
    areaMax: int(search.areaMax, 0, 1e7),
    priceMin: int(search.priceMin, 0, 1e13),
    priceMax: int(search.priceMax, 0, 1e13),
    stratum: int(search.stratum, 1, 6),
    sort: oneOf(SORTS, search.sort),
    view: oneOf(VIEWS, search.view),
    page: int(search.page, 1, MAX_PAGE),
  }
  if (out.sort === 'featured') out.sort = undefined
  if (out.view === 'cards') out.view = undefined
  if (out.page === 1) out.page = undefined
  // Sin claves `undefined` (URL limpia y comparación estable de filtros).
  for (const k of Object.keys(out) as (keyof CatalogSearch)[]) {
    if (out[k] === undefined) delete out[k]
  }
  return out
}

/**
 * Aplica un cambio parcial (`undefined` borra la clave) y normaliza el resultado. Cambiar un
 * filtro o el orden vuelve a la página 1 (la vista no: conserva la página).
 */
export function mergeCatalogSearch(
  prev: CatalogSearch,
  patch: Partial<CatalogSearch>,
): CatalogSearch {
  const resetsPage = Object.keys(patch).some((k) => k !== 'page' && k !== 'view')
  return validateCatalogSearch({ ...prev, ...(resetsPage ? { page: undefined } : {}), ...patch })
}

/** ¿Hay búsqueda o filtros? (orden, vista y página no cuentan). */
export const hasSearchFilters = (s: CatalogSearch) =>
  Object.keys(s).some((k) => k !== 'view' && k !== 'sort' && k !== 'page')

/**
 * ¿el listado es lo principal? Con filtros, en la página 2+ o en la vista Mapa el inicio
 * curado del portal se oculta (la persona está recorriendo resultados, no explorando).
 */
export const isListingMode = (s: CatalogSearch) =>
  hasSearchFilters(s) || (s.page ?? 1) > 1 || s.view === 'map'

/** `?q=…&city=…` con el orden de las claves de `CatalogSearch` (URL estable y compartible). */
export function catalogQueryString(search: CatalogSearch): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(search)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/** Filtros → query de la API (`/public/catalog/:slug/properties`). */
export function toApiQuery(s: CatalogSearch) {
  return {
    search: s.q,
    operationType: s.operationType,
    propertyType: s.propertyType,
    city: s.city,
    zone: s.zone,
    bedroomsMin: s.bedroomsMin,
    bathroomsMin: s.bathroomsMin,
    parkingMin: s.parkingMin,
    areaMin: s.areaMin,
    areaMax: s.areaMax,
    priceMin: s.priceMin,
    priceMax: s.priceMax,
    stratum: s.stratum,
    sort: s.sort ?? 'featured',
  }
}

/** Cantidad de filtros activos (sin contar orden ni búsqueda). */
export function activeFilterCount(s: CatalogSearch): number {
  const keys: (keyof CatalogSearch)[] = [
    'operationType',
    'propertyType',
    'city',
    'zone',
    'bedroomsMin',
    'bathroomsMin',
    'parkingMin',
    'areaMin',
    'areaMax',
    'priceMin',
    'priceMax',
    'stratum',
  ]
  return keys.filter((k) => s[k] !== undefined).length
}
