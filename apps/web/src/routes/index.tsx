import { createFileRoute } from '@tanstack/react-router'
import { PortalPage } from '@/features/portal/portal-page'
import { PORTAL_DESCRIPTION, portalTitle } from '@/features/portal/seo'
import { mergeCatalogSearch, validateCatalogSearch } from '@/features/public-catalog/search'

/**
 * `/`: portal público de inmuebles en venta y arriendo. Igual con o sin sesión (nada del
 * panel). Filtros en la URL (validador sin Zod: va en el arranque). Sin landing de planes ni
 * registro público.
 */
export const Route = createFileRoute('/')({
  validateSearch: validateCatalogSearch,
  head: () => ({
    meta: [{ title: portalTitle({}) }, { name: 'description', content: PORTAL_DESCRIPTION }],
  }),
  component: PortalRoute,
})

function PortalRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PortalPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({
          search: (prev) => (patch === null ? {} : mergeCatalogSearch(prev, patch)),
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
