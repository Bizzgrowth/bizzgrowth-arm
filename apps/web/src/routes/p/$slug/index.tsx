import { createFileRoute } from '@tanstack/react-router'
import { PublicCatalogView } from '@/features/public-catalog/catalog-route'
import { mergeCatalogSearch, validateCatalogSearch } from '@/features/public-catalog/search'

export const Route = createFileRoute('/p/$slug/')({
  // Filtros ↔ URL (`?q=&operationType=rent&city=Medellín…`). Validador sin Zod.
  validateSearch: validateCatalogSearch,
  component: PublicCatalogRoute,
})

function PublicCatalogRoute() {
  const { slug } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PublicCatalogView
      slug={slug}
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
