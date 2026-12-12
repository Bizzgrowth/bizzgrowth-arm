import { useIsFetching } from '@tanstack/react-query'
import { Activity, FlaskConical, HeartPulse, ScrollText } from 'lucide-react'
import { useId, useState } from 'react'
import { EmployeeIaIcon } from '@/components/shared/employee-ia-icon'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/ui/page-header'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { ChatPanel } from './chat-panel'
import { HealthPanel } from './health-panel'
import { type LogSearch, ProcessLogsPanel } from './process-logs-panel'
import { TestRunsPanel } from './test-runs-panel'

export const MONITOR_TABS = ['health', 'logs', 'tests', 'chat'] as const
export type MonitorTab = (typeof MONITOR_TABS)[number]

/** Monitor (solo administradores): salud, registros del pipeline y pruebas del agente. */
export function MonitorPage({
  tab,
  onTabChange,
  logSearch,
  onLogSearchChange,
}: {
  tab: MonitorTab
  onTabChange: (tab: MonitorTab) => void
  /** Filtros de "Registros" en la URL. */
  logSearch?: LogSearch
  onLogSearchChange?: (search: LogSearch) => void
}) {
  const [autoRefresh, setAutoRefresh] = useState(true)
  const switchId = useId()
  const fetching = useIsFetching({ queryKey: queryKeys.monitor.all }) > 0

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Solo administradores"
        title="Monitor"
        description="Salud del Empleado IA, recorrido de cada mensaje y resultados de las pruebas."
      />
      <Tabs value={tab} onValueChange={(v) => onTabChange(v as MonitorTab)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label="Secciones del monitor">
            <TabsTrigger value="health">
              <HeartPulse />
              Salud
            </TabsTrigger>
            <TabsTrigger value="logs">
              <ScrollText />
              Registros
            </TabsTrigger>
            <TabsTrigger value="tests">
              <FlaskConical />
              Pruebas
            </TabsTrigger>
            <TabsTrigger value="chat">
              <EmployeeIaIcon />
              Probar el Empleado IA
            </TabsTrigger>
          </TabsList>
          <div className="flex h-10 items-center gap-2.5 rounded-xl border bg-card px-3 shadow-xs">
            <span className="relative flex size-2" aria-hidden="true">
              <span
                className={cn(
                  'absolute inline-flex size-full rounded-full bg-primary/60',
                  autoRefresh && fetching && 'animate-ping motion-reduce:animate-none',
                )}
              />
              <span
                className={cn(
                  'relative inline-flex size-2 rounded-full',
                  autoRefresh ? 'bg-primary' : 'bg-muted-foreground/40',
                )}
              />
            </span>
            <Label htmlFor={switchId} className="cursor-pointer text-sm">
              Actualizar cada 10 s
            </Label>
            <Switch id={switchId} checked={autoRefresh} onCheckedChange={setAutoRefresh} />
          </div>
        </div>
        <TabsContent value="health">
          <HealthPanel autoRefresh={autoRefresh} />
        </TabsContent>
        <TabsContent value="logs">
          <ProcessLogsPanel
            autoRefresh={autoRefresh}
            search={logSearch}
            onSearchChange={onLogSearchChange}
          />
        </TabsContent>
        <TabsContent value="chat">
          <ChatPanel />
        </TabsContent>
        <TabsContent value="tests">
          <TestRunsPanel autoRefresh={autoRefresh} />
        </TabsContent>
      </Tabs>
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <Activity className="size-3.5" aria-hidden="true" />
        Los datos son solo de tu inmobiliaria.
      </p>
    </div>
  )
}
