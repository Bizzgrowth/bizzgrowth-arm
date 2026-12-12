import { createFileRoute } from '@tanstack/react-router'
import { requireAnyPermission } from '@/features/auth/guards'
import { SettingsPage } from '@/features/settings/settings-page'
import { parseSettingsSearch, SETTINGS_ACCESS } from '@/features/settings/settings-tab-ids'

// `?tab=team` abre directamente la pestaña. Valor desconocido → "general". Validador sin Zod: va
// en el bundle inicial. Solo lo de la inmobiliaria; quien no ve ninguna sección (solo
// lectura) recibe el 404 genérico.
export const Route = createFileRoute('/_app/settings')({
  validateSearch: parseSettingsSearch,
  staticData: { crumb: 'Configuración' },
  beforeLoad: ({ context }) => requireAnyPermission(context.session, SETTINGS_ACCESS),
  head: () => ({ meta: [{ title: 'Configuración · Bizzgrowth ARM' }] }),
  component: SettingsRoute,
})

function SettingsRoute() {
  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <SettingsPage
      tab={tab}
      onTabChange={(t) => void navigate({ search: { tab: t }, replace: true, resetScroll: false })}
    />
  )
}
