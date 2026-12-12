import type {
  AuthPublicConfig,
  PartnerRequestInput,
  PartnerRequestResult,
  PortalHighlights,
  PortalPropertyPage,
} from '@inmobiliaria/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { type CatalogSearch, toApiQuery } from '@/features/public-catalog/search'
import { api, isApiError } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'

/*
 * Portal público: `GET /public/portal/properties|map`. Sin `tenant` = todas las
 * inmobiliarias; con `tenant` = el catálogo de una (`/p/:slug`). Frescura corta (30 s): lo que
 * deja de estar activo desaparece en ≤ 60 s también en una pestaña abierta.
 *
 * sin validar con Zod en el navegador (solo `import type` de contracts): Zod son ~52 KB
 * gzip que la entrada pública no puede cargar. El contrato de estas respuestas lo comprueban las
 * pruebas de la API (`public.int.test.ts`, `portal.int.test.ts` y la conformidad de rutas GET).
 */

/**
 * Tamaño de página del listado del portal (= `PORTAL_PAGE_SIZE` de contracts: 24, divisible
 * entre 1, 2, 3 y 4 columnas). Lo comprueba `tests/features/portal/results-layout.test.tsx`.
 */
export const PORTAL_PAGE_SIZE = 24

const retry = (count: number, error: unknown) =>
  !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2

/** Filtros sin la vista (la vista no cambia los datos). */
const dataFilters = ({ view: _v, ...rest }: CatalogSearch) => rest

/**
 * UNA página numerada (`?page=N` en la URL) en lugar de «Ver más» acumulando: el listado
 * no crece sin fin y cada página se puede compartir. Al cambiar de página se conserva la anterior
 * en pantalla (atenuada) hasta que llega la nueva: sin esqueletos ni saltos.
 */
export const portalPropertiesQuery = (filters: CatalogSearch, tenant?: string) =>
  queryOptions({
    queryKey: queryKeys.publicPortal.properties({ ...dataFilters(filters), tenant }),
    queryFn: ({ signal }) =>
      api.get('/public/portal/properties', {
        query: {
          ...toApiQuery(filters),
          tenant,
          page: filters.page ?? 1,
          pageSize: PORTAL_PAGE_SIZE,
        },
        signal,
      }) as Promise<PortalPropertyPage>,
    placeholderData: keepPreviousData,
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

/** Inicio curado: totales, ciudades con foto, destacados y recién publicados (una petición). */
export const portalHighlightsQuery = (tenant?: string) =>
  queryOptions({
    queryKey: queryKeys.publicPortal.highlights(tenant),
    queryFn: ({ signal }) =>
      api.get('/public/portal/highlights', {
        query: { tenant },
        signal,
      }) as Promise<PortalHighlights>,
    staleTime: STALE_TIMES.publicCatalog,
    retry,
  })

/** Configuración pública de auth (reto anti-bots opcional del formulario de inmobiliarias). */
export const publicAuthConfigQuery = queryOptions({
  queryKey: queryKeys.authConfig,
  queryFn: ({ signal }) => api.get('/auth/config', { signal }) as Promise<AuthPublicConfig>,
  staleTime: 60 * 60_000,
  retry: 1,
})

/** "Publica con nosotros": solicitud de una inmobiliaria (no crea cuenta). */
export function sendPartnerRequest(input: PartnerRequestInput) {
  return api.post('/public/portal/partner-requests', input) as Promise<PartnerRequestResult>
}
