import {
  geoAreaResultSchema,
  geoNearbyResultSchema,
  geoReverseResultSchema,
  geoSearchResultSchema,
  NEARBY_RADIUS_DEFAULT,
} from '@inmobiliaria/contracts'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'

/*
 * Consultas de mapas. Todo pasa por la API (proxy con caché): el navegador nunca llama a
 * Photon/Nominatim/Overpass. Si el proveedor falla la API responde `available: false` y la
 * interfaz lo indica sin romperse.
 */

const HOUR = 60 * 60 * 1000

/** Redondeo para la clave de caché (≈ 11 m): mover el pin un poco no repite consultas. */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4

/** Municipio del formulario: la API restringe la búsqueda a él y nunca salta de ciudad. */
export interface GeoPlaceFilter {
  city?: string
  state?: string
}

const placeParams = (p: GeoPlaceFilter = {}) => ({
  city: p.city?.trim() || undefined,
  state: p.state?.trim() || undefined,
})

export const geoSearchQuery = (
  q: string,
  opts: GeoPlaceFilter & { bias?: { lat: number; lng: number } } = {},
) => {
  const { bias } = opts
  const biasKey = bias ? { lat: Number(bias.lat.toFixed(2)), lng: Number(bias.lng.toFixed(2)) } : {}
  const place = placeParams(opts)
  const filters = {
    ...biasKey,
    city: place.city?.toLowerCase() ?? '',
    state: place.state?.toLowerCase() ?? '',
  }
  return queryOptions({
    queryKey: queryKeys.geo.search(q.trim().toLowerCase(), filters),
    queryFn: ({ signal }) =>
      api.get('/v1/geo/search', {
        schema: geoSearchResultSchema,
        query: { q: q.trim(), limit: 6, ...biasKey, ...place },
        signal,
      }),
    enabled: q.trim().length >= 3,
    staleTime: HOUR,
    retry: false,
    meta: { silentError: true },
  })
}

/** Centro y caja del municipio (sin ciudad: la de la inmobiliaria) para abrir el mapa ahí. */
export const geoAreaQuery = (filter: GeoPlaceFilter = {}) => {
  const place = placeParams(filter)
  return queryOptions({
    queryKey: queryKeys.geo.area(place.city?.toLowerCase() ?? '', place.state?.toLowerCase() ?? ''),
    queryFn: ({ signal }) =>
      api.get('/v1/geo/area', { schema: geoAreaResultSchema, query: place, signal }),
    staleTime: 24 * HOUR,
    retry: false,
    meta: { silentError: true },
  })
}

export const geoReverseQuery = (lat: number, lng: number) =>
  queryOptions({
    queryKey: queryKeys.geo.reverse(r4(lat), r4(lng)),
    queryFn: ({ signal }) =>
      api.get('/v1/geo/reverse', {
        schema: geoReverseResultSchema,
        query: { lat: r4(lat), lng: r4(lng) },
        signal,
      }),
    staleTime: 24 * HOUR,
    retry: false,
    meta: { silentError: true },
  })

export const geoNearbyQuery = (lat: number, lng: number, radius = NEARBY_RADIUS_DEFAULT) =>
  queryOptions({
    queryKey: queryKeys.geo.nearby(r4(lat), r4(lng), radius),
    queryFn: ({ signal }) =>
      api.get('/v1/geo/nearby', {
        schema: geoNearbyResultSchema,
        query: { lat: r4(lat), lng: r4(lng), radius },
        signal,
      }),
    staleTime: 24 * HOUR,
    retry: false,
    meta: { silentError: true },
  })

export const publicNearbyQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: queryKeys.geo.publicNearby(slug, id),
    queryFn: ({ signal }) =>
      api.get(
        `/public/catalog/${encodeURIComponent(slug)}/properties/${encodeURIComponent(id)}/nearby`,
        { schema: geoNearbyResultSchema, signal },
      ),
    staleTime: 24 * HOUR,
    retry: false,
    meta: { silentError: true },
  })
