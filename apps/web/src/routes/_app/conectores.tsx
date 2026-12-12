import { createFileRoute } from '@tanstack/react-router'
import { requireAnyPermission } from '@/features/auth/guards'
import { ConnectorsPage } from '@/features/connectors/connectors-page'
import { CONNECTORS_ACCESS, parseConnectorsSearch } from '@/features/connectors/connectors-tabs'

/**
 * `/conectores`: canales, integraciones y API keys con webhooks. Entra quien vea al menos
 * una sección (admin y asesor); solo lectura recibe el 404 genérico (paridad con la API).
 */
export const Route = createFileRoute('/_app/conectores')({
  validateSearch: parseConnectorsSearch,
  staticData: { crumb: 'Conectores' },
  beforeLoad: ({ context }) => requireAnyPermission(context.session, CONNECTORS_ACCESS),
  head: () => ({ meta: [{ title: 'Conectores · Bizzgrowth ARM' }] }),
  component: ConnectorsRoute,
})

function ConnectorsRoute() {
  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <ConnectorsPage
      tab={tab}
      onTabChange={(t) => void navigate({ search: { tab: t }, replace: true, resetScroll: false })}
    />
  )
}
