import {
  ownerListItemSchema,
  paginatedSchema,
  propertyDetailSchema,
  propertyListItemSchema,
  propertyMediaSchema,
  propertyStatsSchema,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { type PropertySearch, toPropertyApiQuery } from './search'

const listSchema = paginatedSchema(propertyListItemSchema)

export const propertyKeys = {
  ...queryKeys.properties,
  stats: (id: string) => [...queryKeys.properties.detail(id), 'stats'] as const,
  media: (ids: string[]) => [...queryKeys.properties.all, 'media', ids] as const,
}

const mediaListSchema = z.array(propertyMediaSchema)

/**
 * Estado del procesamiento de fotos/videos recién subidos: consulta cada 2 s mientras alguno
 * siga `processing` (fotos: segundos; videos: según su duración).
 */
export function useMediaStatus(ids: string[]) {
  const sorted = [...ids].sort()
  return useQuery({
    queryKey: propertyKeys.media(sorted),
    queryFn: ({ signal }) =>
      api.get('/v1/properties/media', {
        query: { ids: sorted.join(',') },
        schema: mediaListSchema,
        signal,
      }),
    enabled: sorted.length > 0,
    refetchInterval: (q) =>
      q.state.data?.some((m) => m.status === 'processing') !== false ? 2000 : false,
    staleTime: 0,
  })
}

/** Listado paginado con los filtros de la URL. */
export const propertyListQuery = (search: PropertySearch) => {
  const query = toPropertyApiQuery(search)
  return queryOptions({
    queryKey: propertyKeys.list(query),
    queryFn: ({ signal }) => api.get('/v1/properties', { query, schema: listSchema, signal }),
    staleTime: STALE_TIMES.properties,
    placeholderData: keepPreviousData,
  })
}

export const propertyDetailQuery = (id: string) =>
  queryOptions({
    queryKey: propertyKeys.detail(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/properties/${id}`, { schema: propertyDetailSchema, signal }),
    staleTime: STALE_TIMES.properties,
  })

export const propertyStatsQuery = (id: string) =>
  queryOptions({
    queryKey: propertyKeys.stats(id),
    queryFn: ({ signal }) =>
      api.get(`/v1/properties/${id}/stats`, { schema: propertyStatsSchema, signal }),
    staleTime: STALE_TIMES.default,
  })

/**
 * Opciones para selectores de propiedad (leads, citas): búsqueda en servidor con espera al
 * escribir (antes una petición por tecla), 20 resultados.
 */
export function usePropertyOptions(search: string, enabled = true) {
  const deferred = useDebouncedValue(search.trim())
  const query = { search: deferred || undefined, pageSize: 20, sort: 'updatedAt', order: 'desc' }
  return useQuery({
    queryKey: propertyKeys.list({ ...query, picker: true }),
    queryFn: ({ signal }) => api.get('/v1/properties', { query, schema: listSchema, signal }),
    staleTime: STALE_TIMES.properties,
    placeholderData: keepPreviousData,
    enabled,
    select: (page) => page.items,
  })
}

/** Opciones para el selector de propietario del formulario de propiedad. */
export function useOwnerOptions(search: string, enabled = true) {
  const deferred = useDebouncedValue(search.trim())
  const query = { search: deferred || undefined, pageSize: 20 }
  return useQuery({
    queryKey: queryKeys.owners.list({ ...query, picker: true }),
    queryFn: ({ signal }) =>
      api.get('/v1/owners', { query, schema: paginatedSchema(ownerListItemSchema), signal }),
    staleTime: STALE_TIMES.owners,
    placeholderData: keepPreviousData,
    enabled,
    select: (page) => page.items,
  })
}
