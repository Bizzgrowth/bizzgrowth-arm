import { createFileRoute } from '@tanstack/react-router'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import { ASSISTANT_ACCESS, validateAssistantSearch } from '@/features/assistant-config/tabs'
import { requireAnyPermission } from '@/features/auth/guards'

/**
 * `/empleado-ia` — módulo del Empleado IA (antes `/asistente`). El flujo, las pruebas,
 * las versiones y el consumo son de `assistant:configure` (admin): también Conocimiento
 * (`documents:read`, el asesor) y Automatizaciones (`automations:read`). Quien no ve ninguna
 * pestaña (solo lectura) recibe la misma página 404 que una ruta inexistente (paridad con la API).
 */
export const Route = createFileRoute('/_app/empleado-ia')({
  validateSearch: validateAssistantSearch,
  staticData: { crumb: 'Empleado IA' },
  beforeLoad: ({ context }) => requireAnyPermission(context.session, ASSISTANT_ACCESS),
  head: () => ({ meta: [{ title: 'Empleado IA · Bizzgrowth ARM' }] }),
  component: AssistantRoute,
})

function AssistantRoute() {
  const { tab } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AssistantConfigPage
      tab={tab ?? 'flow'}
      onTabChange={(t) =>
        void navigate({ search: t === 'flow' ? {} : { tab: t }, replace: true, resetScroll: false })
      }
    />
  )
}
