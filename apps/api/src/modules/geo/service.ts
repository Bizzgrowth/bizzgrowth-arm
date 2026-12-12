import {
  foldAddress,
  type GeoArea,
  type GeoAreaQuery,
  type GeoAreaResult,
  type GeoNearbyQuery,
  type GeoNearbyResult,
  type GeoPlace,
  type GeoReverseQuery,
  type GeoReverseResult,
  type GeoSearchQuery,
  type GeoSearchResult,
  NEARBY_PER_CATEGORY,
  type NearbyPlace,
  parseColombianAddress,
} from '@inmobiliaria/contracts'
import pkg from '../../../package.json' with { type: 'json' }
import type { Env } from '../../config/env'
import type { AppDeps } from '../../context'
import { errorMessage, type HttpFetch, UpstreamError } from '../../integrations/http'
import type { Logger } from '../../lib/logger'
import { type AddressLookups, geocodeAddress } from './address-geocoder'
import { createPgGeoCache, type GeoCache } from './cache'
import {
  inArea,
  type PhotonStreet,
  photonArea,
  photonStreetSearch,
  photonStreetsNear,
} from './photon-streets'
import * as providers from './providers'
import { Throttle, ThrottleBusyError } from './throttle'

/*
 * Servicio de mapas: geocodificación (autocompletar y reverse) y lugares cercanos con
 * caché en PostgreSQL, espaciado de llamadas por proveedor, timeouts, deduplicación de
 * peticiones simultáneas y degradación elegante (nunca lanza por fallas del proveedor:
 * responde `available: false`).
 */

export interface GeoConfig {
  enabled: boolean
  searchProvider: 'photon' | 'nominatim'
  reverseProvider: 'photon' | 'nominatim'
  nearbyProvider: 'photon' | 'overpass'
  photonUrl: string
  nominatimUrl: string
  overpassUrl: string
  userAgent: string
  countryCodes: string[]
  timeoutMs: number
  overpassTimeoutMs: number
  minIntervalMs: number
  cacheTtlMs: number
}

export function geoConfigFromEnv(env: Env): GeoConfig {
  return {
    enabled: env.GEO_ENABLED,
    searchProvider: env.GEO_SEARCH_PROVIDER,
    reverseProvider: env.GEO_REVERSE_PROVIDER,
    nearbyProvider: env.GEO_NEARBY_PROVIDER,
    photonUrl: env.GEO_PHOTON_URL,
    nominatimUrl: env.GEO_NOMINATIM_URL,
    overpassUrl: env.GEO_OVERPASS_URL,
    userAgent: `BizzgrowthARM/${pkg.version} (+${env.PUBLIC_APP_URL})`,
    countryCodes: env.GEO_COUNTRY_CODES.map((c) => c.toLowerCase()),
    timeoutMs: env.GEO_TIMEOUT_MS,
    overpassTimeoutMs: env.GEO_OVERPASS_TIMEOUT_MS,
    minIntervalMs: env.GEO_MIN_INTERVAL_MS,
    cacheTtlMs: env.GEO_CACHE_TTL_HOURS * 3_600_000,
  }
}

/** La instancia pública de Nominatim prohíbe el autocompletar (política de uso de OSMF). */
export function isPublicNominatim(url: string): boolean {
  try {
    return new URL(url).hostname === 'nominatim.openstreetmap.org'
  } catch {
    return false
  }
}

/**
 * Instancia propia en la red interna (nombre de servicio Docker sin punto, localhost o IPv4
 * privada): sin espaciado de llamadas (el límite de 1 req/s es de las instancias públicas).
 */
export function isInternalUrl(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host === '[::1]' || !host.includes('.')) return true
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/** Contexto de la petición: ciudad de la inmobiliaria si el formulario no trae ciudad. */
export interface GeoSearchContext {
  defaultCity?: string | null
}

export interface GeoService {
  search(q: GeoSearchQuery, ctx?: GeoSearchContext): Promise<GeoSearchResult>
  area(q: GeoAreaQuery, ctx?: GeoSearchContext): Promise<GeoAreaResult>
  reverse(q: GeoReverseQuery): Promise<GeoReverseResult>
  nearby(q: GeoNearbyQuery): Promise<GeoNearbyResult>
}

type Source = 'provider' | 'cache'
type ProviderName = 'photon' | 'nominatim' | 'overpass'

/** Espera máxima en la cola de un proveedor antes de responder degradado. */
const MAX_QUEUE_WAIT_MS = 4000

const normalize = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
const r4 = (n: number) => Math.round(n * 1e4) / 1e4
const fold = (s: string) => normalize(foldAddress(s))

/** El proveedor falló a mitad de la geocodificación por cruce: se responde degradado. */
class GeoUnavailable extends Error {}

/**
 * Municipios candidatos de la búsqueda, en orden: la ciudad escrita en la dirección
 * ("…, Chía") manda sobre la del formulario, y esta sobre la de la inmobiliaria. Se usa el
 * primero que exista (lo escrito tras la placa puede ser un barrio: "Cq 73 # 39-28 Laureles").
 * El departamento solo acompaña a su ciudad.
 */
export function searchPlaces(
  q: { city?: string; state?: string },
  ctx: GeoSearchContext | undefined,
  typed: { city: string | null; state: string | null } | null,
): { city: string; state: string | null }[] {
  const formCity = q.city?.trim() || null
  const formState = q.state?.trim() || null
  const out: { city: string; state: string | null }[] = []
  if (typed?.city) {
    const sameAsForm = !!formCity && fold(formCity) === fold(typed.city)
    out.push({ city: typed.city, state: typed.state ?? (sameAsForm ? formState : null) })
  }
  const base = formCity
    ? { city: formCity, state: formState }
    : ctx?.defaultCity?.trim()
      ? { city: ctx.defaultCity.trim(), state: null }
      : null
  if (base && !out.some((p) => fold(p.city) === fold(base.city))) out.push(base)
  return out
}

export function createGeoService(
  cfg: GeoConfig,
  opts: { cache: GeoCache; fetch?: HttpFetch; logger: Logger },
): GeoService {
  const log = opts.logger
  const http: providers.ProviderHttp = {
    fetch: opts.fetch ?? ((input, init) => fetch(input, init)),
    userAgent: cfg.userAgent,
    timeoutMs: cfg.timeoutMs,
    language: 'es',
    countryCodes: cfg.countryCodes,
  }
  const throttles = new Map<ProviderName, Throttle>()
  const providerUrl: Record<ProviderName, string> = {
    photon: cfg.photonUrl,
    nominatim: cfg.nominatimUrl,
    overpass: cfg.overpassUrl,
  }
  const throttle = (p: ProviderName) => {
    let t = throttles.get(p)
    if (!t) {
      const interval = isInternalUrl(providerUrl[p]) ? 0 : cfg.minIntervalMs
      t = new Throttle(interval, MAX_QUEUE_WAIT_MS)
      throttles.set(p, t)
    }
    return t
  }
  const inflight = new Map<string, Promise<unknown>>()

  // Nominatim público como buscador incumpliría su política: se usa Photon en su lugar.
  const searchProvider =
    cfg.searchProvider === 'nominatim' && isPublicNominatim(cfg.nominatimUrl)
      ? 'photon'
      : cfg.searchProvider
  if (searchProvider !== cfg.searchProvider) {
    log.warn('geo: Nominatim público no permite autocompletar; se usa Photon para la búsqueda')
  }

  // Cercanos con Photon son ~7 consultas por punto: solo contra una instancia PROPIA.
  const nearbyProvider =
    cfg.nearbyProvider === 'photon' && !isInternalUrl(cfg.photonUrl)
      ? 'overpass'
      : cfg.nearbyProvider
  if (nearbyProvider !== cfg.nearbyProvider) {
    log.warn('geo: lugares cercanos con Photon solo con instancia propia; se usa Overpass')
  }

  async function readCache<T>(key: string): Promise<T | undefined> {
    try {
      return await opts.cache.get<T>(key)
    } catch (err) {
      log.warn({ err: errorMessage(err) }, 'geo: caché no disponible (lectura)')
      return undefined
    }
  }

  async function writeCache(key: string, kind: string, value: unknown) {
    try {
      await opts.cache.set(key, kind, value, cfg.cacheTtlMs)
    } catch (err) {
      log.warn({ err: errorMessage(err) }, 'geo: caché no disponible (escritura)')
    }
  }

  /**
   * caché → (petición en curso con la misma clave) → proveedor con espaciado. Devuelve
   * `null` si el proveedor falla (se registra sin la consulta: puede ser una dirección).
   */
  async function cached<T>(
    key: string,
    kind: string,
    provider: ProviderName,
    load: () => Promise<T>,
  ): Promise<{ value: T; source: Source } | null> {
    const hit = await readCache<T>(key)
    if (hit !== undefined) return { value: hit, source: 'cache' }
    let p = inflight.get(key) as Promise<T> | undefined
    if (!p) {
      p = throttle(provider)
        .run(load)
        .then(async (value) => {
          await writeCache(key, kind, value)
          return value
        })
        .finally(() => inflight.delete(key))
      inflight.set(key, p)
    }
    try {
      return { value: await p, source: 'provider' }
    } catch (err) {
      if (err instanceof ThrottleBusyError) {
        log.warn({ provider }, 'geo: proveedor ocupado, respuesta degradada')
      } else {
        const status = err instanceof UpstreamError ? err.status : undefined
        log.warn({ provider, status, err: errorMessage(err) }, 'geo: el proveedor falló')
      }
      return null
    }
  }

  /** Municipio (centro y caja). `undefined` = proveedor caído; `area: null` = no existe. */
  async function resolveArea(city: string, state: string | null) {
    const key = `area:photon:${cfg.countryCodes.join(',')}:${fold(city)}|${fold(state ?? '')}`
    const r = await cached<GeoArea | null>(key, 'area', 'photon', () =>
      photonArea(http, cfg.photonUrl, { city, state }),
    )
    return r ? { area: r.value, source: r.source } : undefined
  }

  /** Primer municipio candidato que existe. `undefined` = proveedor caído. */
  async function firstArea(places: { city: string; state: string | null }[]) {
    let source: Source = 'cache'
    for (const p of places) {
      const r = await resolveArea(p.city, p.state)
      if (!r) return undefined
      if (r.source === 'provider') source = 'provider'
      if (r.area) return { area: r.area, source }
    }
    return { area: null, source }
  }

  function lookupsFor(area: GeoArea | null): AddressLookups {
    const box = area ? area.bbox.join(',') : '-'
    const must = <T>(r: { value: T } | null): T => {
      if (!r) throw new GeoUnavailable()
      return r.value
    }
    return {
      streets: async (name) =>
        must(
          await cached<PhotonStreet[]>(
            `streets:photon:${box}:${fold(name)}`,
            'streets',
            'photon',
            () =>
              photonStreetSearch(http, cfg.photonUrl, {
                q: name,
                bbox: area?.bbox,
                lat: area?.lat,
                lng: area?.lng,
              }),
          ),
        ),
      near: async (lat, lng) =>
        must(
          await cached<PhotonStreet[]>(
            `near:photon:${r4(lat)},${r4(lng)}`,
            'streets',
            'photon',
            () =>
              photonStreetsNear(http, cfg.photonUrl, { lat: r4(lat), lng: r4(lng), radiusKm: 0.4 }),
          ),
        ),
    }
  }

  return {
    async search(q, ctx) {
      if (!cfg.enabled) return { items: [], available: false, source: 'none' }
      const parsed = parseColombianAddress(q.q)
      // Sin cruce no es una dirección completa ("Carrera 70 Laureles"): se busca como texto libre.
      const address = parsed?.cross ? parsed : null
      const resolved = await firstArea(searchPlaces(q, ctx, address))
      if (!resolved) return { items: [], area: null, available: false, source: 'none' }
      const area = resolved.area

      // Dirección con cruce ("Calle 7 # 3A-2"): esquina aproximada dentro del municipio.
      if (address) {
        try {
          const found = await geocodeAddress(address, area, lookupsFor(area))
          return { items: found ? [found] : [], area, available: true, source: 'provider' }
        } catch (err) {
          if (!(err instanceof GeoUnavailable)) throw err
          return { items: [], area, available: false, source: 'none' }
        }
      }

      // Lugar con nombre o texto libre: restringido a la caja del municipio.
      const lat = q.lat ?? area?.lat
      const lng = q.lng ?? area?.lng
      const bias =
        lat !== undefined && lng !== undefined ? `${lat.toFixed(2)},${lng.toFixed(2)}` : '-'
      const box = area ? area.bbox.join(',') : '-'
      const key = `search:${searchProvider}:${cfg.countryCodes.join(',')}:${bias}:${box}:${q.limit}:${normalize(q.q)}`
      const query = { q: q.q, lat, lng, limit: q.limit, bbox: area?.bbox }
      const r = await cached<GeoPlace[]>(key, 'search', searchProvider, () =>
        searchProvider === 'photon'
          ? providers.photonSearch(http, cfg.photonUrl, query)
          : providers.nominatimSearch(http, cfg.nominatimUrl, query),
      )
      if (!r) return { items: [], area, available: false, source: 'none' }
      // Nunca saltar de ciudad: aunque el proveedor ignore la caja, se filtra aquí.
      const items = area ? r.value.filter((p) => inArea(area, p)) : r.value
      return { items, area, available: true, source: r.source }
    },

    async area(q, ctx) {
      if (!cfg.enabled) return { area: null, available: false, source: 'none' }
      const places = searchPlaces(q, ctx, null)
      if (places.length === 0) return { area: null, available: true, source: 'none' }
      const r = await firstArea(places)
      return r
        ? { area: r.area, available: true, source: r.source }
        : { area: null, available: false, source: 'none' }
    },

    async reverse(q) {
      if (!cfg.enabled) return { place: null, available: false, source: 'none' }
      // ~11 m: suficiente para una dirección y hace útil la caché.
      const lat = r4(q.lat)
      const lng = r4(q.lng)
      const p = cfg.reverseProvider
      const key = `reverse:${p}:${lat},${lng}`
      const r = await cached<GeoPlace | null>(key, 'reverse', p, () =>
        p === 'photon'
          ? providers.photonReverse(http, cfg.photonUrl, { lat, lng })
          : providers.nominatimReverse(http, cfg.nominatimUrl, { lat, lng }),
      )
      return r
        ? { place: r.value, available: true, source: r.source }
        : { place: null, available: false, source: 'none' }
    },

    async nearby(q) {
      const center = { lat: r4(q.lat), lng: r4(q.lng) }
      if (!cfg.enabled) {
        return { center, radius: q.radius, items: [], available: false, source: 'none' }
      }
      const p = nearbyProvider
      const key = `nearby:${p}:${center.lat},${center.lng}:${q.radius}`
      const query = { ...center, radius: q.radius, perCategory: NEARBY_PER_CATEGORY }
      const r = await cached<NearbyPlace[]>(key, 'nearby', p, () =>
        p === 'photon'
          ? providers.photonNearby(http, cfg.photonUrl, query)
          : providers.overpassNearby(
              { ...http, timeoutMs: cfg.overpassTimeoutMs },
              cfg.overpassUrl,
              query,
            ),
      )
      return r
        ? { center, radius: q.radius, items: r.value, available: true, source: r.source }
        : { center, radius: q.radius, items: [], available: false, source: 'none' }
    },
  }
}

/** Un servicio por proceso (comparte espaciado y peticiones en curso entre rutas). */
const services = new WeakMap<object, GeoService>()

export function geoServiceFor(deps: Pick<AppDeps, 'env' | 'data' | 'logger'>): GeoService {
  let svc = services.get(deps.data)
  if (!svc) {
    svc = createGeoService(geoConfigFromEnv(deps.env), {
      cache: createPgGeoCache(deps.data),
      logger: deps.logger.child({ module: 'geo' }),
    })
    services.set(deps.data, svc)
  }
  return svc
}
