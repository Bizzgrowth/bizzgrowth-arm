import { createFileRoute } from '@tanstack/react-router'
import { requirePermission } from '@/features/auth/guards'
import { MonitorPage } from '@/features/monitor/monitor-page'

type MonitorTab = 'health' | 'logs' | 'tests' | 'chat'
const TABS: readonly MonitorTab[] = ['health', 'logs', 'tests', 'chat']

interface MonitorSearch {
  tab?: MonitorTab
  /** Filtros de "Registros". Llegan sin validar: el panel los comprueba. */
  phone?: unknown
  step?: unknown
  status?: unknown
}

// `?tab=logs` abre directamente la pestaña. Validador sin Zod y mínimo (va en el bundle inicial):
// los filtros de "Registros" pasan tal cual y `ProcessLogsPanel` los valida.
const validateSearch = (search: Record<string, unknown>): MonitorSearch => ({
  ...(search as Omit<MonitorSearch, 'tab'>),
  tab:
    TABS.includes(search.tab as MonitorTab) && search.tab !== 'health'
      ? (search.tab as MonitorTab)
      : undefined,
})

export const Route = createFileRoute('/_app/monitor')({
  validateSearch,
  staticData: { crumb: 'Monitor' },
  beforeLoad: ({ context }) => requirePermission(context.session, 'monitor:view'),
  head: () => ({ meta: [{ title: 'Monitor · Bizzgrowth ARM' }] }),
  component: MonitorRoute,
})

function MonitorRoute() {
  const { tab, phone, step, status } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <MonitorPage
      tab={tab ?? 'health'}
      logSearch={{ phone, step, status }}
      onLogSearchChange={(s) =>
        void navigate({
          search: (prev) => ({
            tab: prev.tab,
            phone: s.phone || undefined,
            step: s.step || undefined,
            status: s.status || undefined,
          }),
          replace: true,
          resetScroll: false,
        })
      }
      onTabChange={(t) =>
        void navigate({
          search: t === 'health' ? {} : { tab: t },
          replace: true,
          resetScroll: false,
        })
      }
    />
  )
}
