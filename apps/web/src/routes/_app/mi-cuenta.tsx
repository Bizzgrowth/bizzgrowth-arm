import { createFileRoute } from '@tanstack/react-router'
import { AccountPage } from '@/features/account/account-page'
import { parseAccountSearch } from '@/features/account/account-tabs'

// Mi cuenta (todos los roles). `?tab=security` abre la sección; desconocido → "profile".
export const Route = createFileRoute('/_app/mi-cuenta')({
  validateSearch: parseAccountSearch,
  staticData: { crumb: 'Mi cuenta' },
  head: () => ({ meta: [{ title: 'Mi cuenta · Bizzgrowth ARM' }] }),
  component: AccountRoute,
})

function AccountRoute() {
  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AccountPage
      tab={tab}
      onTabChange={(t) => void navigate({ search: { tab: t }, replace: true, resetScroll: false })}
    />
  )
}
