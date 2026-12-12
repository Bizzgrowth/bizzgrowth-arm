import {
  formatCOP,
  type ListingFilter,
  listingHeading,
  listingTitle,
  OPERATION_TYPES,
  type OperationType,
  PROPERTY_TYPE_SEO,
  PROPERTY_TYPES,
  type PropertyType,
} from '@inmobiliaria/contracts'
import type { InventoryItem } from '../robots/inventory'
import { clip } from './seo'

/*
 * Páginas de BÚSQUEDA indexables del portal: «Apartamentos en venta en Bogotá»,
 * «Inmuebles en venta y arriendo en Medellín»… Se generan SOLO desde el inventario publicado y
 * escalan solas con cada inmobiliaria o ciudad nueva. Reglas para no publicar páginas vacías,
 * casi vacías ni duplicadas (Google las castiga):
 *  - al menos LANDING_MIN_LISTINGS inmuebles;
 *  - una página general (ciudad sola, o tipo + operación en todo el país) solo si muestra MÁS que
 *    cada una de sus búsquedas más concretas (si no, sería la misma lista con otro título);
 *  - ninguna repite el inventario entero (eso ya es el inicio).
 * La URL es la del buscador del portal (`/?operationType=…&propertyType=…&city=…`, mismo orden que
 * escribe la web): los enlaces internos y el canonical coinciden. Funciones puras.
 */

export const LANDING_MIN_LISTINGS = 3
/** Inmuebles del `ItemList` de cada página (la primera página del listado). */
export const LANDING_LIST_SIZE = 24

export type LandingItem = InventoryItem & { slug: string; tenantName: string }

export interface Landing {
  filter: { operationType?: OperationType; propertyType?: PropertyType; city?: string }
  /** Ruta con la query canónica (`/?city=Bogot%C3%A1`). */
  path: string
  heading: string
  title: string
  count: number
  lastmod: Date
  items: LandingItem[]
}

/** Clave sin tildes ni mayúsculas (Bogotá = bogota = BOGOTÁ). */
export const normalizeKey = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

export const matchesOperation = (p: InventoryItem, op: OperationType) =>
  op === 'sale'
    ? p.operationType === 'sale' || p.isForSale
    : p.operationType === 'rent' || p.isForRent

/** Query en el orden de la web (`operationType`, `propertyType`, `city`). */
export function landingPath(f: Landing['filter']): string {
  const params = new URLSearchParams()
  if (f.operationType) params.set('operationType', f.operationType)
  if (f.propertyType) params.set('propertyType', f.propertyType)
  if (f.city) params.set('city', f.city)
  const qs = params.toString()
  return qs ? `/?${qs}` : '/'
}

/** Ciudades del inventario con su nombre más usado, de la que más inmuebles tiene a la que menos. */
export function citiesOf(items: readonly InventoryItem[]): { name: string; count: number }[] {
  const byKey = new Map<string, { names: Map<string, number>; count: number }>()
  for (const p of items) {
    if (!p.city) continue
    const key = normalizeKey(p.city)
    const entry = byKey.get(key) ?? { names: new Map(), count: 0 }
    entry.count++
    entry.names.set(p.city, (entry.names.get(p.city) ?? 0) + 1)
    byKey.set(key, entry)
  }
  return [...byKey.values()]
    .map((e) => ({
      name:
        [...e.names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
        '',
      count: e.count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/**
 * Filtro de los TEXTOS: el de la URL más lo que todos sus inmuebles comparten (una ciudad donde
 * todo está en venta dice «en venta», no «en venta y arriendo»).
 */
function textFilter(filter: Landing['filter'], set: readonly LandingItem[]): ListingFilter {
  const types = new Set(set.map((p) => p.propertyType))
  const ops = OPERATION_TYPES.filter((op) => set.some((p) => matchesOperation(p, op)))
  const [type] = types
  return {
    ...filter,
    ...(!filter.propertyType && types.size === 1 && type ? { propertyType: type } : {}),
    ...(!filter.operationType && ops.length === 1 && ops[0] ? { operationType: ops[0] } : {}),
  }
}

/** Inmuebles que muestra la búsqueda (misma semántica que el filtro del portal). */
export function itemsFor(filter: Landing['filter'], items: readonly LandingItem[]): LandingItem[] {
  return items.filter(
    (p) =>
      (!filter.city || normalizeKey(p.city) === normalizeKey(filter.city)) &&
      (!filter.propertyType || p.propertyType === filter.propertyType) &&
      (!filter.operationType || matchesOperation(p, filter.operationType)),
  )
}

function build(filter: Landing['filter'], set: LandingItem[]): Landing {
  const text = textFilter(filter, set)
  return {
    filter,
    path: landingPath(filter),
    heading: listingHeading(text),
    title: listingTitle(text),
    count: set.length,
    lastmod: new Date(Math.max(...set.map((p) => p.updatedAt.getTime()))),
    items: set.slice(0, LANDING_LIST_SIZE),
  }
}

/** Todas las páginas de búsqueda que hoy merecen indexarse (ver reglas arriba). */
export function landingPages(items: readonly LandingItem[]): Landing[] {
  const total = items.length
  const cities = citiesOf(items)
  const inCity = (city: string) => items.filter((p) => normalizeKey(p.city) === normalizeKey(city))
  const leaves: Landing[] = []
  const pages: Landing[] = []
  for (const city of cities) {
    const cityItems = inCity(city.name)
    for (const propertyType of PROPERTY_TYPES) {
      for (const operationType of OPERATION_TYPES) {
        const set = cityItems.filter(
          (p) => p.propertyType === propertyType && matchesOperation(p, operationType),
        )
        if (set.length >= LANDING_MIN_LISTINGS) {
          leaves.push(build({ operationType, propertyType, city: city.name }, set))
        }
      }
    }
    const biggestLeaf = Math.max(
      0,
      ...leaves.filter((l) => l.filter.city === city.name).map((l) => l.count),
    )
    if (cityItems.length >= LANDING_MIN_LISTINGS && cityItems.length > biggestLeaf) {
      if (cityItems.length < total) pages.push(build({ city: city.name }, cityItems))
    }
  }
  for (const propertyType of PROPERTY_TYPES) {
    for (const operationType of OPERATION_TYPES) {
      const set = items.filter(
        (p) => p.propertyType === propertyType && matchesOperation(p, operationType),
      )
      const biggestLeaf = Math.max(
        0,
        ...leaves
          .filter(
            (l) =>
              l.filter.propertyType === propertyType && l.filter.operationType === operationType,
          )
          .map((l) => l.count),
      )
      if (set.length >= LANDING_MIN_LISTINGS && set.length > biggestLeaf && set.length < total) {
        pages.push(build({ operationType, propertyType }, set))
      }
    }
  }
  // Las búsquedas concretas (tipo + operación + ciudad) siempre van: son lo que la gente escribe
  // («apartamentos en venta en …») aunque hoy coincidan con todo el inventario.
  return [...pages, ...leaves]
}

/** Parámetros que no cambian el contenido (seguimiento, vista y orden): no cuentan. */
const IGNORED_PARAMS = /^(?:utm_.+|fbclid|gclid|msclkid|view|sort)$/

/** Parámetros que cambian el contenido (sin los ignorados). */
export function contentParams(params: URLSearchParams): [string, string][] {
  return [...params.entries()].filter(([k]) => !IGNORED_PARAMS.test(k))
}

const same = (a: string | undefined, b: string | undefined) =>
  normalizeKey(a ?? '') === normalizeKey(b ?? '')

/**
 * Página de búsqueda indexable que corresponde a la query (o null). Si la búsqueda no es una
 * página propia pero muestra EXACTAMENTE los mismos inmuebles que una más concreta (p. ej.
 * `/?city=X` cuando en X solo hay apartamentos en venta), se devuelve esa: el documento lleva su
 * canonical (misma lista, una sola URL indexada) y los enlaces del portal por ciudad no apuntan a
 * una página sin indexar.
 */
export function matchLanding(
  params: URLSearchParams,
  pages: readonly Landing[],
  items: readonly LandingItem[] = [],
): Landing | null {
  const entries = contentParams(params)
  const keys = entries.map(([k]) => k)
  if (keys.length === 0 || new Set(keys).size !== keys.length) return null
  if (keys.some((k) => k !== 'operationType' && k !== 'propertyType' && k !== 'city')) return null
  const q = Object.fromEntries(entries)
  const exact = pages.find(
    (p) =>
      (p.filter.operationType ?? '') === (q.operationType ?? '') &&
      (p.filter.propertyType ?? '') === (q.propertyType ?? '') &&
      same(p.filter.city, q.city),
  )
  if (exact) return exact
  const op = OPERATION_TYPES.find((o) => o === q.operationType)
  const type = PROPERTY_TYPES.find((t) => t === q.propertyType)
  if ((q.operationType && !op) || (q.propertyType && !type)) return null
  const count = itemsFor({ operationType: op, propertyType: type, city: q.city }, items).length
  if (count === 0) return null
  return (
    pages.find(
      (p) =>
        p.count === count &&
        (!op || p.filter.operationType === op) &&
        (!type || p.filter.propertyType === type) &&
        (!q.city || same(p.filter.city, q.city)),
    ) ?? null
  )
}

// --- Textos (desde los datos, sin relleno de palabras clave) -----------------------------------

/** «Bogotá, Medellín y Cali». */
export function joinEs(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}`
}

/** Une frases hasta `max` caracteres: las opcionales (las últimas) se caen si no caben. */
export function fitSentences(parts: readonly (string | null)[], max = 160): string {
  let out = ''
  for (const part of parts) {
    if (!part) continue
    const next = out ? `${out} ${part}` : part
    if (next.length <= max) out = next
  }
  return out
}

const rangeOf = (values: number[]) =>
  values.length ? { min: Math.min(...values), max: Math.max(...values) } : null

const areaLabel = (n: number) => `${Math.round(n)} m²`

/** «desde $ 302.353.400, de 51 a 77 m²» (solo COP y solo con datos). */
export function priceAndArea(items: readonly InventoryItem[]): string | null {
  const prices = rangeOf(
    items.flatMap((p) => (p.price !== null && p.currency === 'COP' ? [p.price] : [])),
  )
  const areas = rangeOf(items.flatMap((p) => (p.area ? [p.area] : [])))
  const parts = [
    prices ? `desde ${formatCOP(prices.min)}` : null,
    areas
      ? Math.round(areas.min) === Math.round(areas.max)
        ? areaLabel(areas.min)
        : `de ${Math.round(areas.min)} a ${areaLabel(areas.max)}`
      : null,
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

const noun = (n: number, type?: PropertyType) =>
  type
    ? n === 1
      ? PROPERTY_TYPE_SEO[type].one
      : PROPERTY_TYPE_SEO[type].many
    : n === 1
      ? 'inmueble'
      : 'inmuebles'

const opPhrase = (op?: OperationType) =>
  op === 'sale' ? 'en venta' : op === 'rent' ? 'en arriendo' : 'en venta y arriendo'

/** Descripción de una página de búsqueda (140–160 caracteres cuando los datos alcanzan). */
export function landingDescription(page: Landing, all: readonly LandingItem[]): string {
  const count = page.count
  const set = itemsFor(page.filter, all)
  const f = textFilter(page.filter, set)
  const where = f.city ? `en ${f.city}` : 'en Colombia'
  const facts = priceAndArea(set)
  const zones = f.city
    ? [...new Set(set.flatMap((p) => (p.zone ? [p.zone] : [])))].slice(0, 3)
    : citiesOf(set)
        .slice(0, 3)
        .map((c) => c.name)
  return fitSentences([
    `${count} ${noun(count, f.propertyType)} ${opPhrase(f.operationType)} ${where}${facts ? `, ${facts}` : ''}.`,
    zones.length > 1 ? `${f.city ? 'Zonas' : 'Ciudades'}: ${joinEs(zones)}.` : null,
    'Fotos, precios y ubicación de cada uno.',
    'Agenda tu visita por WhatsApp.',
  ])
}

/** Resumen del inventario para el inicio (null si no hay nada publicado). */
export function homeSummary(items: readonly InventoryItem[]) {
  if (items.length === 0) return null
  const types = PROPERTY_TYPES.map((t) => ({
    t,
    n: items.filter((p) => p.propertyType === t).length,
  }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
  const ops = OPERATION_TYPES.filter((op) => items.some((p) => matchesOperation(p, op)))
  const filter: ListingFilter = {
    ...(types.length === 1 && types[0] ? { propertyType: types[0].t } : {}),
    ...(ops.length === 1 && ops[0] ? { operationType: ops[0] } : {}),
  }
  const cities = citiesOf(items)
  const typeList = joinEs(
    types
      .slice(0, 3)
      .map((x, i) => (i === 0 ? PROPERTY_TYPE_SEO[x.t].title : PROPERTY_TYPE_SEO[x.t].many)),
  )
  const topCities = cities.slice(0, 3).map((c) => c.name)
  const lead = `${typeList} ${opPhrase(ops.length === 1 ? ops[0] : undefined)} en Colombia: ${items.length} ${noun(items.length)} ${items.length === 1 ? 'publicado' : 'publicados'} en ${joinEs(topCities)}${cities.length > topCities.length ? ' y más ciudades' : ''}, con fotos, precios y ubicación.`
  // El cierre más completo que quepa en 160 caracteres.
  const close = [
    'Agenda tu visita por WhatsApp con Bizzgrowth ARM.',
    'Agenda tu visita por WhatsApp.',
  ].find((c) => lead.length + 1 + c.length <= 160)
  return {
    heading: listingHeading(filter),
    cities,
    description: lead.length > 160 ? clip(lead, 160) : fitSentences([lead, close ?? null]),
  }
}
