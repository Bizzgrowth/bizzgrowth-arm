import type { PublicProperty, PublicPropertyPage, PublicTenant } from '@inmobiliaria/contracts'
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { PORTAL_PAGE_SIZE } from '@/features/portal/api'
import { api, isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { type CatalogSearch, toApiQuery } from './search'

/*
 * Catálogo público de una inmobiliaria. Sin Zod en el navegador (ver features/portal/api.ts):
 * el contrato lo comprueban las pruebas de la API. La ficha y el catálogo llegan además con sus
 * datos INCRUSTADOS en el documento (`GET /seo/p/*`): la primera pintura no espera a la API.
 */

const base = (slug: string) => `/public/catalog/${encodeURIComponent(slug)}`

/** No reintenta 404 (slug o inmueble inexistente): se muestra la página de "no encontrado". */
const retry = (count: number, error: unknown) =>
  !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2

export const publicTenantQuery = (slug: string) =>
  queryOptions({
    queryKey: queryKeys.publicCatalog.tenant(slug),
    queryFn: ({ signal }) => api.get(base(slug), { signal }) as Promise<PublicTenant>,
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

export const publicPropertiesQuery = (slug: string, filters: CatalogSearch) =>
  infiniteQueryOptions({
    queryKey: queryKeys.publicCatalog.properties(slug, { ...filters }),
    queryFn: ({ signal, pageParam }) =>
      api.get(`${base(slug)}/properties`, {
        query: { ...toApiQuery(filters), page: pageParam, pageSize: PORTAL_PAGE_SIZE },
        signal,
      }) as Promise<PublicPropertyPage>,
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

/** Primera página por fecha (la usa el collage de destacadas del hero del catálogo). */
export const FEATURED_QUERY = { page: 1, pageSize: 12, sort: 'recent' } as const

/** Destacadas para el collage del hero (primera página del orden por defecto). */
export const publicFeaturedQuery = (slug: string) =>
  queryOptions({
    queryKey: queryKeys.publicCatalog.properties(slug, { featured: true }),
    queryFn: ({ signal }) =>
      api.get(`${base(slug)}/properties`, {
        query: { ...FEATURED_QUERY },
        signal,
      }) as Promise<PublicPropertyPage>,
    select: (page) => {
      const featured = page.items.filter((p) => p.isFeatured && p.images.length > 0)
      const rest = page.items.filter((p) => !p.isFeatured && p.images.length > 0)
      return [...featured, ...rest].slice(0, 5)
    },
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

export const publicPropertyQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: queryKeys.publicCatalog.property(slug, id),
    queryFn: ({ signal }) =>
      api.get(`${base(slug)}/properties/${encodeURIComponent(id)}`, {
        signal,
      }) as Promise<PublicProperty>,
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

/** P-1: suma una vista (sin bloquear ni mostrar errores). */
export function registerPublicView(slug: string, id: string) {
  return api.post(`${base(slug)}/properties/${encodeURIComponent(id)}/view`).catch(() => undefined)
}

/** Elemento del listado: sin descripción ni videos, con la miniatura de la portada. */
export type PublicListItem = PublicPropertyPage['items'][number]
