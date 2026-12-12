import type { PublicPropertyPage } from '@inmobiliaria/contracts'
import { formatMoney } from '@/components/shared/formatters'
import type {
  CatalogOperation,
  CatalogPropertyType,
  CatalogSearch,
  CatalogSort,
} from '@/features/public-catalog/search'
import { PORTAL_PROPERTY_TYPES } from '@/lib/property-types'

/* Filtros del portal: tipos, opciones, conteo y textos de resumen (sin React). */

export type Facets = PublicPropertyPage['facets']
export type Patch = Partial<CatalogSearch>

export const ALL = '__all'
export const ALL_TYPES: readonly CatalogPropertyType[] = PORTAL_PROPERTY_TYPES

export const SORT_LABELS: Record<CatalogSort, string> = {
  featured: 'Destacados primero',
  recent: 'Más recientes',
  price_asc: 'Precio: menor a mayor',
  price_desc: 'Precio: mayor a menor',
  area_desc: 'Mayor área',
}

/** Órdenes elegibles (el primero, `featured`, es el de por defecto: sin clave en la URL). */
export const SORT_OPTIONS = ['recent', 'price_asc', 'price_desc', 'area_desc'] as const

export const OPERATION_OPTIONS: { value: CatalogOperation | undefined; label: string }[] = [
  { value: undefined, label: 'Todo' },
  { value: 'sale', label: 'Comprar' },
  { value: 'rent', label: 'Arrendar' },
]

/**
 * Filtros que cuentan para el botón "Filtros (N)" (sin búsqueda, orden, vista ni página). * la operación cuenta: ahora también se elige en el panel de filtros.
 */
const FILTER_KEYS = [
  'operationType',
  'propertyType',
  'city',
  'zone',
  'bedroomsMin',
  'bathroomsMin',
  'parkingMin',
  'stratum',
  'priceMin',
  'priceMax',
  'areaMin',
  'areaMax',
] as const satisfies readonly (keyof CatalogSearch)[]

export const countFilters = (s: CatalogSearch) =>
  FILTER_KEYS.filter((k) => s[k] !== undefined).length

export const digits = (v: string) => v.replace(/\D/g, '')
export const grouped = (v: string) => (v ? new Intl.NumberFormat('es-CO').format(Number(v)) : '')

/** "$ 450 M", "1,2 mil M": cifras cortas para fichas y marcadores del mapa. */
export const shortMoney = (n: number) =>
  n >= 1e9
    ? `${(n / 1e9).toLocaleString('es-CO', { maximumFractionDigits: 1 })} mil M`
    : n >= 1e6
      ? `${(n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M`
      : formatMoney(n)

export function priceSummary(s: CatalogSearch) {
  const short = shortMoney
  if (s.priceMin !== undefined && s.priceMax !== undefined)
    return `${short(s.priceMin)} – ${short(s.priceMax)}`
  if (s.priceMin !== undefined) return `Desde ${short(s.priceMin)}`
  if (s.priceMax !== undefined) return `Hasta ${short(s.priceMax)}`
  return 'Precio'
}
