import type { PublicPageData } from '@inmobiliaria/contracts'
import { PUBLIC_PAGE_DATA_ID } from '@inmobiliaria/contracts/seo'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, StrictMode } from 'react'
import { PORTAL_PAGE_SIZE } from '@/features/portal/api'
import { PublicLayout } from '@/features/public/public-layout'
import { FEATURED_QUERY } from '@/features/public-catalog/api'
import { CatalogNotFound } from '@/features/public-catalog/catalog-not-found'
import { queryKeys } from '@/lib/query-keys'
import { MotionProvider } from '@/motion/motion-provider'

/*
 * Páginas públicas DINÁMICAS de la entrada pública: catálogo `/p/:slug` y ficha
 * `/p/:slug/propiedades/:id`. El documento lo arma la API (`GET /seo/p/*`) sobre el esqueleto del
 * build y trae los datos incrustados (`PUBLIC_PAGE_DATA_ID`): se siembran en la caché y la página
 * se pinta sin esperar a la API (y sin parpadeo de esqueletos).
 */

export type DynamicRoute =
  | { kind: 'catalog'; slug: string }
  | { kind: 'property'; slug: string; id: string }
  | { kind: 'unknown'; slug: string }

export function matchDynamicRoute(pathname: string): DynamicRoute | null {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] !== 'p' || !parts[1]) return null
  const slug = parts[1].toLowerCase()
  if (parts.length === 2) return { kind: 'catalog', slug }
  if (parts.length === 4 && parts[2] === 'propiedades' && parts[3]) {
    return { kind: 'property', slug, id: parts[3] }
  }
  return { kind: 'unknown', slug }
}

function readPageData(): PublicPageData {
  const el = document.getElementById(PUBLIC_PAGE_DATA_ID)
  if (!el?.textContent) return {}
  try {
    return JSON.parse(el.textContent) as PublicPageData
  } catch {
    return {}
  }
}

/** Siembra la caché con lo que trajo el documento (mismas claves que las consultas). */
export function seedPageData(
  queryClient: QueryClient,
  route: DynamicRoute,
  data: PublicPageData,
  hasQuery: boolean,
) {
  const { slug } = route
  if (data.tenant && data.tenant.slug === slug) {
    queryClient.setQueryData(queryKeys.publicCatalog.tenant(slug), data.tenant)
  }
  if (route.kind === 'property' && data.property?.id === route.id) {
    queryClient.setQueryData(queryKeys.publicCatalog.property(slug, route.id), data.property)
  }
  if (route.kind === 'catalog') {
    if (data.featured?.page === FEATURED_QUERY.page) {
      queryClient.setQueryData(
        queryKeys.publicCatalog.properties(slug, { featured: true }),
        data.featured,
      )
    }
    // El listado incrustado es el de SIN filtros: con `?q=…` lo pide la página.
    if (!hasQuery && data.listing?.page === 1 && data.listing.pageSize === PORTAL_PAGE_SIZE) {
      queryClient.setQueryData(queryKeys.publicPortal.properties({ tenant: slug }), data.listing)
    }
  }
}

/** Cada página en su chunk (el esqueleto de la API precarga solo el suyo). */
async function page(route: DynamicRoute): Promise<ReactNode> {
  if (route.kind === 'catalog') {
    const { default: CatalogPage } = await import('./pages/catalog')
    return <CatalogPage slug={route.slug} />
  }
  if (route.kind === 'property') {
    const { default: PropertyPage } = await import('./pages/property')
    return <PropertyPage slug={route.slug} id={route.id} />
  }
  return <CatalogNotFound kind="property" slug={route.slug} />
}

/** Árbol de React de la página dinámica (o null si la ruta no es del catálogo público). */
export async function renderDynamicPage(
  pathname: string,
  queryClient: QueryClient,
): Promise<ReactNode> {
  const route = matchDynamicRoute(pathname)
  if (!route) return null
  seedPageData(queryClient, route, readPageData(), window.location.search.length > 1)
  const content = await page(route)
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionProvider>
          <PublicLayout slug={route.slug}>{content}</PublicLayout>
        </MotionProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
