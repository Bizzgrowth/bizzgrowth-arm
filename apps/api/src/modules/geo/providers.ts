import type { GeoPlace, NearbyCategory, NearbyPlace } from '@inmobiliaria/contracts'
import { type HttpFetch, requestJson, UpstreamError } from '../../integrations/http'
import { distanceMeters } from './geometry'

/*
 * Adaptadores de proveedores (datos de OpenStreetMap, ODbL). Funciones puras de
 * "petición → respuesta normalizada": sin caché ni límites (eso lo hace service.ts).
 *   - Photon (komoot): búsqueda mientras se escribe (autocompletar), reverse y, con instancia
 *     PROPIA, lugares cercanos por categoría (`/reverse` con `osm_tag`).
 *   - Nominatim: reverse y búsqueda. Su política PROHÍBE el autocompletar en la instancia
 *     pública: usar `nominatim` como buscador solo con una instancia propia.
 *   - Overpass: lugares cercanos por categoría (proveedor público de respaldo).
 */

export interface ProviderHttp {
  fetch: HttpFetch
  userAgent: string
  timeoutMs: number
  /** Idioma preferido de los nombres (Nominatim `accept-language`). */
  language: string
  countryCodes: string[]
}

const headers = (h: ProviderHttp) => ({ 'User-Agent': h.userAgent, Accept: 'application/json' })

export const clean = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null

function uniqueJoin(parts: (string | null | undefined)[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    const t = p?.trim()
    if (!t) continue
    const k = t.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  return out.join(', ')
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

// ---------------------------------------------------------------- Photon

/** Error de red sin respuesta (no un timeout): conexión cortada o rechazada. */
const isConnectionError = (err: unknown) =>
  err instanceof UpstreamError && err.status === 0 && !/timeout|abort/i.test(err.message)

/**
 * GET a Photon con UN reintento si la conexión se cortó: al reemplazar el índice semanal, el
 * proceso anterior se apaga y una conexión keep-alive que le apuntaba se cierra (medido: 1 de
 * 1 456 consultas en el relevo). El reintento abre conexión nueva hacia el proceso vigente.
 */
export async function photonGet(
  h: ProviderHttp,
  url: URL,
): Promise<{ features?: PhotonFeature[] }> {
  const get = () =>
    requestJson<{ features?: PhotonFeature[] }>(h.fetch, 'photon', url.href, {
      headers: headers(h),
      timeoutMs: h.timeoutMs,
    })
  try {
    return await get()
  } catch (err) {
    if (!isConnectionError(err)) throw err
    return get()
  }
}

export interface PhotonFeature {
  geometry?: { coordinates?: [number, number] }
  properties?: Record<string, unknown>
}

/** Primer valor de una lista OSM `a;b;c` (varios negocios o direcciones en un mismo punto). */
export const firstOf = (v: unknown): string | null => clean(clean(v)?.split(';')[0])

/**
 * `preferAddress` (reverse): primero "calle número"; el `name` de un punto suele ser el de un
 * negocio (a veces varios separados por `;`).
 */
export function photonToPlace(f: PhotonFeature, preferAddress = false): GeoPlace | null {
  const c = f.geometry?.coordinates
  const p = f.properties ?? {}
  if (!c || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null
  // Un resultado de tipo calle trae el nombre de la vía en `name` y no en `street`.
  const street = firstOf(p.street) ?? (p.type === 'street' ? firstOf(p.name) : null)
  const houseNumber = firstOf(p.housenumber)
  const streetLine = street
    ? uniqueJoin([`${street}${houseNumber ? ` ${houseNumber}` : ''}`])
    : null
  const rawName = firstOf(p.name)
  // Photon repite la calle como nombre: se prefiere "calle número".
  const poi = rawName && rawName !== street ? rawName : null
  const name = (preferAddress ? (streetLine ?? poi) : (poi ?? streetLine)) ?? clean(p.city)
  if (!name) return null
  const neighbourhood = clean(p.district) ?? clean(p.locality)
  const city = clean(p.city) ?? clean(p.county)
  const type = String(p.osm_type ?? '')
    .charAt(0)
    .toUpperCase()
  return {
    id: `osm:${type || 'X'}${String(p.osm_id ?? `${c[1]},${c[0]}`)}`,
    name,
    label: uniqueJoin([name, streetLine, neighbourhood, city, clean(p.state)]),
    street,
    houseNumber,
    neighbourhood,
    city,
    state: clean(p.state),
    country: clean(p.country),
    countryCode: clean(p.countrycode)?.toLowerCase() ?? null,
    lat: round6(c[1]),
    lng: round6(c[0]),
  }
}

/** Una calle larga llega partida en varios tramos con la misma etiqueta: se deja el primero. */
function uniqueLabel() {
  const seen = new Set<string>()
  return (p: GeoPlace) => {
    const k = p.label.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  }
}

function byCountry(h: ProviderHttp) {
  return (p: GeoPlace) =>
    h.countryCodes.length === 0 || !p.countryCode || h.countryCodes.includes(p.countryCode)
}

export async function photonSearch(
  h: ProviderHttp,
  base: string,
  q: { q: string; lat?: number; lng?: number; limit: number; bbox?: readonly number[] },
): Promise<GeoPlace[]> {
  const url = new URL('/api', base)
  url.searchParams.set('q', q.q)
  // caja del municipio [oeste, sur, este, norte]: Photon no devuelve nada fuera de ella.
  if (q.bbox) url.searchParams.set('bbox', q.bbox.join(','))
  // Pide más de lo necesario: luego se filtra por país.
  url.searchParams.set('limit', String(Math.min(20, q.limit * 3)))
  if (q.lat !== undefined && q.lng !== undefined) {
    url.searchParams.set('lat', String(q.lat))
    url.searchParams.set('lon', String(q.lng))
  }
  const body = await photonGet(h, url)
  return (body?.features ?? [])
    .map((f) => photonToPlace(f))
    .filter((p): p is GeoPlace => p !== null)
    .filter(byCountry(h))
    .filter(uniqueLabel())
    .slice(0, q.limit)
}

export async function photonReverse(
  h: ProviderHttp,
  base: string,
  q: { lat: number; lng: number },
): Promise<GeoPlace | null> {
  const url = new URL('/reverse', base)
  url.searchParams.set('lat', String(q.lat))
  url.searchParams.set('lon', String(q.lng))
  // Varios candidatos (ordenados por distancia) para elegir una DIRECCIÓN y no el negocio más
  // cercano: en Colombia casi ningún punto de OSM trae número de casa, la vía sí.
  url.searchParams.set('limit', '5')
  url.searchParams.set('radius', '0.3')
  const body = await photonGet(h, url)
  const best = pickAddress(body?.features ?? [])
  return best ? photonToPlace(best, true) : null
}

/** Con número de casa → la vía más cercana → el primero. */
export function pickAddress(features: PhotonFeature[]): PhotonFeature | undefined {
  const has = (f: PhotonFeature, k: string) => typeof f.properties?.[k] === 'string'
  return (
    features.find((f) => has(f, 'street') && has(f, 'housenumber')) ??
    features.find((f) => f.properties?.type === 'street') ??
    features[0]
  )
}

/**
 * Lugares cercanos con Photon PROPIO: `/reverse` filtrado por etiquetas OSM (`osm_tag`
 * repetido = O lógico), una consulta por grupo y en paralelo. Los paraderos van aparte para que
 * no desplacen a las estaciones. Medido con el recorte del Valle de Aburrá: 6 grupos en paralelo
 * ≈ 270 ms sin caché (Overpass público: 20–40 s). Solo con instancia propia: el Photon público no
 * está pensado para este volumen.
 */
export function photonNearbyGroups(): string[][] {
  const groups = new Map<string, string[]>()
  for (const r of RULES) {
    for (const v of Object.keys(r.values)) {
      const g = r.key === 'highway' ? 'bus_stop' : r.category
      const list = groups.get(g) ?? []
      list.push(`${r.key}:${v}`)
      groups.set(g, list)
    }
  }
  return [...groups.values()]
}

const OSM_TYPES: Record<string, string> = { N: 'node', W: 'way', R: 'relation' }

/** Feature de Photon → elemento con etiquetas (mismo clasificador que Overpass). */
export function photonToElement(f: PhotonFeature): OverpassElement | null {
  const c = f.geometry?.coordinates
  const p = f.properties ?? {}
  const key = clean(p.osm_key)
  const value = clean(p.osm_value)
  const name = firstOf(p.name)
  if (!c || typeof c[0] !== 'number' || typeof c[1] !== 'number' || !key || !value || !name) {
    return null
  }
  const tags: Record<string, string> = { [key]: value, name }
  const extra = p.extra
  if (extra && typeof extra === 'object' && 'station' in extra) {
    const station = clean((extra as Record<string, unknown>).station)
    if (station) tags.station = station
  }
  return {
    type: OSM_TYPES[String(p.osm_type ?? '').toUpperCase()] ?? 'x',
    id: typeof p.osm_id === 'number' ? p.osm_id : undefined,
    lat: c[1],
    lon: c[0],
    tags,
  }
}

/** Máximo de candidatos por grupo (tope `-max-reverse-results` de Photon: 50). */
const PHOTON_NEARBY_LIMIT = 50

export async function photonNearby(
  h: ProviderHttp,
  base: string,
  q: { lat: number; lng: number; radius: number; perCategory: number },
): Promise<NearbyPlace[]> {
  const bodies = await Promise.all(
    photonNearbyGroups().map((tags) => {
      const url = new URL('/reverse', base)
      url.searchParams.set('lat', String(q.lat))
      url.searchParams.set('lon', String(q.lng))
      url.searchParams.set('radius', String(q.radius / 1000))
      url.searchParams.set('limit', String(PHOTON_NEARBY_LIMIT))
      for (const t of tags) url.searchParams.append('osm_tag', t)
      return photonGet(h, url)
    }),
  )
  const elements = bodies
    .flatMap((b) => b?.features ?? [])
    .map(photonToElement)
    .filter((e): e is OverpassElement => e !== null)
  return overpassToNearby(elements, q, q.perCategory).filter((p) => p.distanceMeters <= q.radius)
}

// ---------------------------------------------------------------- Nominatim

interface NominatimItem {
  osm_type?: string
  osm_id?: number
  lat?: string
  lon?: string
  name?: string
  display_name?: string
  address?: Record<string, string>
}

/**
 * `preferAddress` (reverse): primero "calle número"; el `name` de Nominatim en un punto suele
 * ser el de un negocio (a veces varios separados por `;`).
 */
export function nominatimToPlace(r: NominatimItem, preferAddress = false): GeoPlace | null {
  const lat = Number(r.lat)
  const lng = Number(r.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const a = r.address ?? {}
  const street = clean(a.road) ?? clean(a.pedestrian)
  const houseNumber = clean(a.house_number)
  const streetLine = street ? `${street}${houseNumber ? ` ${houseNumber}` : ''}` : null
  const neighbourhood =
    clean(a.neighbourhood) ?? clean(a.suburb) ?? clean(a.quarter) ?? clean(a.city_district)
  const city = clean(a.city) ?? clean(a.town) ?? clean(a.village) ?? clean(a.municipality)
  const poi = clean(r.name)?.split(';')[0]?.trim() || null
  const name =
    (preferAddress ? (streetLine ?? poi) : (poi ?? streetLine)) ??
    neighbourhood ??
    city ??
    clean(r.display_name)
  if (!name) return null
  return {
    id: `osm:${String(r.osm_type ?? 'x')
      .charAt(0)
      .toUpperCase()}${r.osm_id ?? `${lat},${lng}`}`,
    name,
    label: uniqueJoin([name, streetLine, neighbourhood, city, clean(a.state)]),
    street,
    houseNumber,
    neighbourhood,
    city,
    state: clean(a.state),
    country: clean(a.country),
    countryCode: clean(a.country_code)?.toLowerCase() ?? null,
    lat: round6(lat),
    lng: round6(lng),
  }
}

function nominatimParams(h: ProviderHttp, url: URL) {
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('accept-language', h.language)
}

export async function nominatimSearch(
  h: ProviderHttp,
  base: string,
  q: { q: string; limit: number; bbox?: readonly number[] },
): Promise<GeoPlace[]> {
  const url = new URL('/search', base)
  nominatimParams(h, url)
  url.searchParams.set('q', q.q)
  url.searchParams.set('limit', String(q.limit))
  // solo dentro del municipio (viewbox = oeste,norte,este,sur + bounded).
  if (q.bbox) {
    const [w, so, e, n] = q.bbox
    url.searchParams.set('viewbox', [w, n, e, so].join(','))
    url.searchParams.set('bounded', '1')
  }
  if (h.countryCodes.length) url.searchParams.set('countrycodes', h.countryCodes.join(','))
  const body = await requestJson<NominatimItem[]>(h.fetch, 'nominatim', url.href, {
    headers: headers(h),
    timeoutMs: h.timeoutMs,
  })
  return (Array.isArray(body) ? body : [])
    .map((r) => nominatimToPlace(r))
    .filter((p): p is GeoPlace => p !== null)
    .filter(uniqueLabel())
}

export async function nominatimReverse(
  h: ProviderHttp,
  base: string,
  q: { lat: number; lng: number },
): Promise<GeoPlace | null> {
  const url = new URL('/reverse', base)
  nominatimParams(h, url)
  url.searchParams.set('lat', String(q.lat))
  url.searchParams.set('lon', String(q.lng))
  url.searchParams.set('zoom', '18')
  const body = await requestJson<NominatimItem & { error?: string }>(
    h.fetch,
    'nominatim',
    url.href,
    { headers: headers(h), timeoutMs: h.timeoutMs },
  )
  if (!body || body.error) return null
  return nominatimToPlace(body, true)
}

// ---------------------------------------------------------------- Overpass

const BUS_STOP = 'Paradero de bus'

/** Reglas de clasificación (etiqueta OSM → categoría + subtipo legible). */
const RULES: { category: NearbyCategory; key: string; values: Record<string, string> }[] = [
  {
    category: 'transport',
    key: 'railway',
    values: { station: 'Estación', halt: 'Estación', tram_stop: 'Parada de tranvía' },
  },
  { category: 'transport', key: 'aerialway', values: { station: 'Estación de cable' } },
  { category: 'transport', key: 'amenity', values: { bus_station: 'Terminal de buses' } },
  { category: 'transport', key: 'highway', values: { bus_stop: BUS_STOP } },
  {
    category: 'school',
    key: 'amenity',
    values: {
      school: 'Colegio',
      kindergarten: 'Jardín infantil',
      college: 'Instituto',
      university: 'Universidad',
    },
  },
  {
    category: 'supermarket',
    key: 'shop',
    values: { supermarket: 'Supermercado', greengrocer: 'Fruver' },
  },
  { category: 'supermarket', key: 'amenity', values: { marketplace: 'Plaza de mercado' } },
  { category: 'park', key: 'leisure', values: { park: 'Parque' } },
  {
    category: 'health',
    key: 'amenity',
    values: {
      hospital: 'Hospital',
      clinic: 'Clínica',
      doctors: 'Consultorio',
      pharmacy: 'Droguería',
    },
  },
  {
    category: 'mall',
    key: 'shop',
    values: { mall: 'Centro comercial', department_store: 'Almacén por departamentos' },
  },
]

export function overpassQuery(lat: number, lng: number, radius: number): string {
  const around = `(around:${radius},${lat.toFixed(6)},${lng.toFixed(6)})`
  const lines = RULES.map((r) => {
    const values = Object.keys(r.values).join('|')
    const kind = r.key === 'highway' ? 'node' : 'nwr'
    return `  ${kind}["${r.key}"~"^(${values})$"]["name"]${around};`
  })
  return `[out:json][timeout:40];\n(\n${lines.join('\n')}\n);\nout center tags 400;`
}

export interface OverpassElement {
  type?: string
  id?: number
  lat?: number
  lon?: number
  center?: { lat?: number; lon?: number }
  tags?: Record<string, string>
}

function classify(tags: Record<string, string>): { category: NearbyCategory; kind: string } | null {
  for (const r of RULES) {
    const v = tags[r.key]
    const kind = v ? r.values[v] : undefined
    if (!kind) continue
    if (r.category === 'transport' && tags.station === 'subway')
      return { category: r.category, kind: 'Estación de metro' }
    return { category: r.category, kind }
  }
  return null
}

/** Normaliza, quita duplicados (mismo nombre y categoría) y deja los N más cercanos por categoría. */
export function overpassToNearby(
  elements: OverpassElement[],
  center: { lat: number; lng: number },
  perCategory: number,
): NearbyPlace[] {
  const best = new Map<string, NearbyPlace>()
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat
    const lng = el.lon ?? el.center?.lon
    const name = clean(el.tags?.name)
    if (typeof lat !== 'number' || typeof lng !== 'number' || !name || !el.tags) continue
    const c = classify(el.tags)
    if (!c) continue
    const place: NearbyPlace = {
      id: `osm:${String(el.type ?? 'x')
        .charAt(0)
        .toUpperCase()}${el.id ?? `${lat},${lng}`}`,
      name,
      category: c.category,
      kind: c.kind,
      lat: round6(lat),
      lng: round6(lng),
      distanceMeters: Math.round(distanceMeters(center, { lat, lng })),
    }
    const key = `${c.category}:${name.toLowerCase()}`
    const prev = best.get(key)
    if (!prev || place.distanceMeters < prev.distanceMeters) best.set(key, place)
  }
  const sorted = [...best.values()].sort((a, b) => a.distanceMeters - b.distanceMeters)
  const count = new Map<string, number>()
  return sorted.filter((p) => {
    const n = count.get(p.category) ?? 0
    const k = count.get(`kind:${p.kind}`) ?? 0
    // Los paraderos abundan: como mucho 2, para que quepan las estaciones de metro/cable.
    if (n >= perCategory || (p.kind === BUS_STOP && k >= 2)) return false
    count.set(p.category, n + 1)
    count.set(`kind:${p.kind}`, k + 1)
    return true
  })
}

export async function overpassNearby(
  h: ProviderHttp,
  endpoint: string,
  q: { lat: number; lng: number; radius: number; perCategory: number },
): Promise<NearbyPlace[]> {
  const body = await requestJson<{ elements?: OverpassElement[] }>(h.fetch, 'overpass', endpoint, {
    method: 'POST',
    headers: { ...headers(h), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ data: overpassQuery(q.lat, q.lng, q.radius) }).toString(),
    timeoutMs: h.timeoutMs,
  })
  return overpassToNearby(body?.elements ?? [], q, q.perCategory)
}
