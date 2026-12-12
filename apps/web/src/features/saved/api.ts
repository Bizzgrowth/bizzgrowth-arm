import type { PortalSavedResult } from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api, isApiError } from '@/lib/api-client'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * `GET /public/portal/saved?ids=…`: cuáles de los guardados siguen publicados. Sin Zod en
 * el navegador (como el resto del portal): el contrato lo prueban la API y la conformidad de mocks.
 * La clave usa los ids ORDENADOS: guardar en otro orden no repite la petición.
 */
export const savedPropertiesQuery = (ids: readonly string[]) => {
  const sorted = [...ids].sort()
  return queryOptions({
    queryKey: ['public', 'portal', 'saved', sorted.join(',')] as const,
    queryFn: ({ signal }) =>
      api.get('/public/portal/saved', {
        query: { ids: sorted.join(',') },
        signal,
      }) as Promise<PortalSavedResult>,
    enabled: sorted.length > 0,
    staleTime: STALE_TIMES.publicCatalog,
    // Al quitar uno se sigue viendo la lista anterior mientras llega la nueva (sin parpadeo).
    placeholderData: keepPreviousData,
    retry: (count, error) =>
      !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2,
  })
}
