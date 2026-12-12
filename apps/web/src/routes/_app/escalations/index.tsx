import { createFileRoute } from '@tanstack/react-router'
import { EscalationsPage } from '@/features/escalations/escalations-page'
import { validateEscalationsSearch } from '@/features/escalations/search'

export const Route = createFileRoute('/_app/escalations/')({
  validateSearch: validateEscalationsSearch,
  staticData: { crumb: 'Escalaciones' },
  head: () => ({ meta: [{ title: 'Escalaciones · Bizzgrowth ARM' }] }),
  component: EscalationsRoute,
})

function EscalationsRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <EscalationsPage
      search={search}
      onSearchChange={(patch) =>
        void navigate({
          search: (prev) => ({ ...prev, ...patch }),
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
