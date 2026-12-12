import { foldAddress, type GeoArea, parseVia, type ViaRef } from '@inmobiliaria/contracts'
import type { StreetSegment } from './crossing'
import { clean, firstOf, type PhotonFeature, type ProviderHttp, photonGet } from './providers'

/*
 * Consultas de Photon para la geocodificación por cruce y el municipio:
 *   - tramos de una vía por nombre dentro de la caja del municipio (`layer=street` + `bbox`);
 *   - tramos de vías alrededor de un punto (`/reverse` con `layer=street`): las dos vías de la
 *     esquina y sus vecinas (para saber hacia dónde crecen las placas);
 *   - el municipio (`layer=city|county|state`): centro y caja para no saltar de ciudad.
 * Photon devuelve por cada tramo un punto y su caja (`extent` = [oeste, norte, este, sur]); quita
 * los tramos repetidos de una misma calle, por eso se combinan la búsqueda y el reverse.
 */

export interface PhotonStreet extends StreetSegment {
  name: string
  via: ViaRef | null
  city: string | null
  state: string | null
  district: string | null
}

function toExtent(v: unknown): StreetSegment['extent'] {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number')) return null
  const [w, n, e, s] = v as [number, number, number, number]
  return [Math.min(w, e), Math.min(s, n), Math.max(w, e), Math.max(s, n)]
}

export function photonToStreet(f: PhotonFeature): PhotonStreet | null {
  const c = f.geometry?.coordinates
  const p = f.properties ?? {}
  const name = firstOf(p.name)
  if (!c || typeof c[0] !== 'number' || typeof c[1] !== 'number' || !name) return null
  if (p.type !== undefined && p.type !== 'street') return null
  return {
    name,
    via: parseVia(name),
    lat: c[1],
    lng: c[0],
    extent: toExtent(p.extent),
    city: clean(p.city) ?? clean(p.county),
    state: clean(p.state),
    district: clean(p.district) ?? clean(p.locality),
  }
}

const streets = (body: { features?: PhotonFeature[] }) =>
  (body?.features ?? []).map(photonToStreet).filter((s): s is PhotonStreet => s !== null)

/** Tramos de la vía `q` ("Calle 7") dentro de la caja del municipio. */
export async function photonStreetSearch(
  h: ProviderHttp,
  base: string,
  q: { q: string; bbox?: readonly number[]; lat?: number; lng?: number },
): Promise<PhotonStreet[]> {
  const url = new URL('/api', base)
  url.searchParams.set('q', q.q)
  url.searchParams.set('layer', 'street')
  url.searchParams.set('limit', '20')
  if (q.bbox) url.searchParams.set('bbox', q.bbox.join(','))
  if (q.lat !== undefined && q.lng !== undefined) {
    url.searchParams.set('lat', String(q.lat))
    url.searchParams.set('lon', String(q.lng))
  }
  return streets(await photonGet(h, url))
}

/** Tramos de vías a menos de `radiusKm` de un punto (ordenados por distancia). */
export async function photonStreetsNear(
  h: ProviderHttp,
  base: string,
  q: { lat: number; lng: number; radiusKm: number },
): Promise<PhotonStreet[]> {
  const url = new URL('/reverse', base)
  url.searchParams.set('lat', String(q.lat))
  url.searchParams.set('lon', String(q.lng))
  url.searchParams.set('radius', String(q.radiusKm))
  url.searchParams.set('layer', 'street')
  url.searchParams.set('limit', '50')
  return streets(await photonGet(h, url))
}

const fold = (s: string | null | undefined) =>
  foldAddress(s ?? '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(d c|dc|distrito capital)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Margen alrededor de la caja del municipio (≈ 1 km) y caja mínima si Photon no trae `extent`. */
const MARGIN_DEG = 0.01
const FALLBACK_HALF_DEG = 0.05

/**
 * Elige el municipio entre los candidatos de Photon: mismo nombre (sin tildes; "Bogotá" =
 * "Bogotá, Distrito Capital"), del país configurado y, si se indicó, del departamento. Centro =
 * el punto del casco urbano (`place`); caja = la del límite municipal si existe.
 */
export function pickArea(
  features: PhotonFeature[],
  city: string,
  state: string | null,
  countryCodes: string[],
): GeoArea | null {
  const want = fold(city)
  const wantState = fold(state)
  if (!want) return null
  const local = features.filter((f) => {
    const cc = clean(f.properties?.countrycode)?.toLowerCase()
    return !countryCodes.length || !cc || countryCodes.includes(cc)
  })
  const nameOf = (f: PhotonFeature) => fold(clean(f.properties?.name))
  // Nombre exacto primero ("Bogotá" y no "Bogotá Cachivera"); si no hay, el que empieza igual.
  const exact = local.filter((f) => nameOf(f) === want)
  const named = exact.length ? exact : local.filter((f) => nameOf(f).startsWith(`${want} `))
  // El departamento desempata homónimos ("La Unión"); si no coincide ninguno (p. ej. "Bogotá,
  // Cundinamarca") se usa solo el nombre.
  const inState = named.filter((f) => {
    const st = fold(clean(f.properties?.state))
    return !!st && (st.includes(wantState) || wantState.includes(st))
  })
  const candidates = wantState && inState.length ? inState : named
  if (candidates.length === 0) return null
  const isPlace = (f: PhotonFeature) => f.properties?.osm_key === 'place'
  const center = candidates.find(isPlace) ?? candidates[0]
  const withBox =
    candidates.find((f) => f.properties?.type === 'county' && toExtent(f.properties?.extent)) ??
    candidates.find((f) => isPlace(f) && toExtent(f.properties?.extent)) ??
    candidates.find((f) => toExtent(f.properties?.extent))
  const c = center?.geometry?.coordinates
  if (!center || !c || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null
  const e = toExtent(withBox?.properties?.extent) ?? [
    c[0] - FALLBACK_HALF_DEG,
    c[1] - FALLBACK_HALF_DEG,
    c[0] + FALLBACK_HALF_DEG,
    c[1] + FALLBACK_HALF_DEG,
  ]
  const r = (n: number) => Math.round(n * 1e5) / 1e5
  const p = center.properties ?? {}
  return {
    name: firstOf(p.name) ?? city,
    state: clean(p.state) ?? (p.type === 'state' ? firstOf(p.name) : null),
    lat: r(c[1]),
    lng: r(c[0]),
    bbox: [r(e[0] - MARGIN_DEG), r(e[1] - MARGIN_DEG), r(e[2] + MARGIN_DEG), r(e[3] + MARGIN_DEG)],
  }
}

export async function photonArea(
  h: ProviderHttp,
  base: string,
  q: { city: string; state: string | null },
): Promise<GeoArea | null> {
  const url = new URL('/api', base)
  url.searchParams.set('q', q.state ? `${q.city}, ${q.state}` : q.city)
  for (const l of ['city', 'county', 'state']) url.searchParams.append('layer', l)
  url.searchParams.set('limit', '10')
  const body = await photonGet(h, url)
  return pickArea(body?.features ?? [], q.city, q.state, h.countryCodes)
}

/** ¿El punto está dentro de la caja del municipio? */
export const inArea = (area: GeoArea, p: { lat: number; lng: number }) =>
  p.lng >= area.bbox[0] && p.lat >= area.bbox[1] && p.lng <= area.bbox[2] && p.lat <= area.bbox[3]
