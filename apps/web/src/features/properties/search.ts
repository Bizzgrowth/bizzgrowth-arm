import type { OperationType, PropertyStatus, PropertyType } from '@inmobiliaria/contracts'

/*
 * Parámetros de la URL del listado de propiedades (`/properties?op=rent&city=Medellín…`).
 * Validador sin Zod: `validateSearch` corre en el bundle inicial. Los valores por defecto no
 * se escriben en la URL.
 */

const TYPES: readonly PropertyType[] = [
  'house',
  'apartment',
  'land',
  'commercial',
  'office',
  'warehouse',
]
const OPS: readonly OperationType[] = ['sale', 'rent']
const STATUSES: readonly PropertyStatus[] = ['active', 'inactive', 'sold', 'rented']
export const PROPERTY_SORTS = ['createdAt', 'updatedAt', 'price', 'title', 'viewCount'] as const
export type PropertySort = (typeof PROPERTY_SORTS)[number]

export interface PropertySearch {
  view?: 'grid' | 'table'
  page?: number
  q?: string
  type?: PropertyType
  op?: OperationType
  status?: PropertyStatus
  city?: string
  zone?: string
  min?: number
  max?: number
  beds?: number
  featured?: boolean
  sort?: PropertySort
  order?: 'asc' | 'desc'
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  list.includes(v as T) ? (v as T) : undefined

const text = (v: unknown, max = 120): string | undefined => {
  if (typeof v !== 'string' && typeof v !== 'number') return undefined
  const s = String(v).trim().slice(0, max)
  return s || undefined
}

const int = (v: unknown, min = 0): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN
  return Number.isFinite(n) && n >= min ? Math.floor(n) : undefined
}

export function validatePropertySearch(raw: Record<string, unknown>): PropertySearch {
  const page = int(raw.page, 1)
  return {
    view: raw.view === 'table' ? raw.view : undefined,
    page: page && page > 1 ? page : undefined,
    q: text(raw.q, 200),
    type: oneOf(TYPES, raw.type),
    op: oneOf(OPS, raw.op),
    status: oneOf(STATUSES, raw.status),
    city: text(raw.city),
    zone: text(raw.zone),
    min: int(raw.min),
    max: int(raw.max),
    beds: int(raw.beds, 1),
    featured: raw.featured === true || raw.featured === 'true' ? true : undefined,
    sort: oneOf(PROPERTY_SORTS, raw.sort),
    order: raw.order === 'asc' ? 'asc' : undefined,
  }
}

export const PROPERTY_PAGE_SIZE = 12

/** URL → query de `GET /v1/properties` (nombres del contrato). */
export function toPropertyApiQuery(s: PropertySearch) {
  return {
    page: s.page ?? 1,
    pageSize: PROPERTY_PAGE_SIZE,
    search: s.q,
    propertyType: s.type,
    operationType: s.op,
    status: s.status,
    city: s.city,
    zone: s.zone,
    priceMin: s.min,
    priceMax: s.max,
    bedroomsMin: s.beds,
    isFeatured: s.featured,
    sort: s.sort ?? 'createdAt',
    order: s.order ?? (s.sort === 'title' ? 'asc' : 'desc'),
  }
}

/** Cantidad de filtros activos (para el contador del botón "Filtros"). */
export function activeFilterCount(s: PropertySearch): number {
  return [s.type, s.op, s.status, s.city, s.zone, s.min, s.max, s.beds, s.featured].filter(
    (v) => v !== undefined,
  ).length
}
