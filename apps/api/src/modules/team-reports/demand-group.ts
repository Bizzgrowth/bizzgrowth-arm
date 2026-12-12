import { type DemandGroup, PROPERTY_TYPE_LABELS, type PropertyType } from '@inmobiliaria/contracts'

/*
 * Agrupación DETERMINISTA de la demanda insatisfecha (puro, sin IA ni texto libre): las
 * búsquedas del Empleado IA con pocos o ningún resultado se juntan por criterios estructurados
 * —operación, tipo, ciudad, zona, habitaciones mínimas y tope de precio en escalones— y se cuentan
 * los CLIENTES (conversaciones distintas) que pidieron cada cosa. Ciudad y zona se comparan sin
 * tildes, mayúsculas ni espacios de más; se muestra la forma escrita más frecuente.
 */

export interface SearchRow {
  conversationId: string | null
  operationType: string | null
  propertyType: string | null
  city: string | null
  zone: string | null
  bedroomsMin: number | null
  priceMax: number | null
  resultTotal: number
  createdAt: Date
}

/** Texto normalizado para comparar (sin tildes, minúsculas, espacios simples). */
export function normalizePlace(v: string | null | undefined): string | null {
  const s = (v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
  return s || null
}

/**
 * Escalón del tope de precio, hacia arriba: dos cifras significativas en múltiplos de 5
 * (340 M → 350 M, 1.230 M → 1.500 M, 2,3 M → 2,5 M). Así «menos de 340» y «menos de 350» son el
 * mismo pedido.
 */
export function priceBucket(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return null
  const step = 5 * 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1)
  return Math.ceil(v / step) * step
}

const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 })

/** «$350 M», «$1.500 M», «$2,5 M», «$800.000». */
export function formatPrice(v: number): string {
  return v >= 1_000_000 ? `$${nf.format(v / 1_000_000)} M` : `$${nf.format(v)}`
}

const OPERATION: Record<string, string> = { sale: 'en venta', rent: 'en arriendo' }

/** «apartamento en venta, 3+ hab., Chía (El Centro), hasta $350 M». */
export function demandLabel(g: {
  operationType: string | null
  propertyType: string | null
  city: string | null
  zone: string | null
  bedroomsMin: number | null
  priceMax: number | null
}): string {
  const type = g.propertyType
    ? (PROPERTY_TYPE_LABELS[g.propertyType as PropertyType] ?? g.propertyType).toLowerCase()
    : 'inmueble'
  const parts = [[type, g.operationType ? OPERATION[g.operationType] : null].filter(Boolean)]
    .map((p) => p.join(' '))
    .concat(g.bedroomsMin && g.bedroomsMin > 0 ? [`${g.bedroomsMin}+ hab.`] : [])
  const place = [g.city, g.zone ? (g.city ? `(${g.zone})` : g.zone) : null]
    .filter(Boolean)
    .join(' ')
  if (place) parts.push(place)
  if (g.priceMax) parts.push(`hasta ${formatPrice(g.priceMax)}`)
  return parts.join(', ')
}

interface Acc {
  rows: SearchRow[]
  clients: Set<string>
  cities: Map<string, number>
  zones: Map<string, number>
}

/** Empate entre formas escritas: la que empieza en mayúscula sin gritar y con tildes («Chía»). */
const tidiness = (s: string) =>
  (s[0] === s[0]?.toUpperCase() && s !== s.toUpperCase() ? 2 : 0) +
  (s.normalize('NFD').length > s.length ? 1 : 0)

const mostFrequent = (m: Map<string, number>): string | null => {
  const ranked = [...m.entries()].sort(
    ([a, na], [b, nb]) => nb - na || tidiness(b) - tidiness(a) || a.localeCompare(b),
  )
  return ranked[0]?.[0] ?? null
}

const bump = (m: Map<string, number>, v: string | null) => {
  const s = v?.trim()
  if (s) m.set(s, (m.get(s) ?? 0) + 1)
}

/**
 * Grupos ordenados por clientes (desc), luego búsquedas y la más reciente. Una búsqueda sin
 * ningún criterio no dice qué falta: se descarta. `fewResultsMax`: hasta cuántos resultados
 * cuenta como «no hay suficiente».
 */
export function groupDemand(rows: SearchRow[], fewResultsMax: number, limit = 20): DemandGroup[] {
  const groups = new Map<string, Acc>()
  for (const r of rows) {
    if (r.resultTotal > fewResultsMax) continue
    const price = priceBucket(r.priceMax)
    const city = normalizePlace(r.city)
    const zone = normalizePlace(r.zone)
    const bedrooms = r.bedroomsMin && r.bedroomsMin > 0 ? r.bedroomsMin : null
    if (!r.operationType && !r.propertyType && !city && !zone && !bedrooms && !price) continue
    const key = [r.operationType, r.propertyType, city, zone, bedrooms, price]
      .map((v) => v ?? '')
      .join('|')
    let g = groups.get(key)
    if (!g) {
      g = { rows: [], clients: new Set(), cities: new Map(), zones: new Map() }
      groups.set(key, g)
    }
    g.rows.push(r)
    // Sin conversación (borrada): cada búsqueda cuenta como un cliente aparte.
    g.clients.add(r.conversationId ?? `busqueda:${g.rows.length}`)
    bump(g.cities, r.city)
    bump(g.zones, r.zone)
  }
  const out: DemandGroup[] = []
  for (const [key, g] of groups) {
    const first = g.rows[0] as SearchRow
    const lastAt = new Date(Math.max(...g.rows.map((r) => r.createdAt.getTime())))
    const base = {
      operationType: (first.operationType as DemandGroup['operationType']) ?? null,
      propertyType: (first.propertyType as DemandGroup['propertyType']) ?? null,
      city: mostFrequent(g.cities),
      zone: mostFrequent(g.zones),
      bedroomsMin: first.bedroomsMin && first.bedroomsMin > 0 ? first.bedroomsMin : null,
      priceMax: priceBucket(first.priceMax),
    }
    out.push({
      key,
      ...base,
      clients: g.clients.size,
      searches: g.rows.length,
      noResults: g.rows.filter((r) => r.resultTotal === 0).length,
      lastAt: lastAt.toISOString(),
      label: demandLabel(base),
    })
  }
  return out
    .sort(
      (a, b) =>
        b.clients - a.clients ||
        b.searches - a.searches ||
        b.lastAt.localeCompare(a.lastAt) ||
        a.key.localeCompare(b.key),
    )
    .slice(0, limit)
}
