import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarRange, Plus, RefreshCw } from 'lucide-react'
import { m } from 'motion/react'
import { lazy, Suspense } from 'react'
import { formatRelative } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import { LiveIndicator } from '@/features/escalations/escalations-page'
import { useEscalationsRealtime } from '@/features/escalations/use-escalations-realtime'
import { DemandPanel } from '@/features/team-reports/demand-panel'
import { staggerContainer } from '@/motion/presets'
import { openEscalationsQueryOptions, statsQueryOptions } from './api'
import { DashboardChartsSkeleton } from './components/charts-skeleton'
import { KpiGrid, SecondaryMetrics } from './components/kpi-grid'
import { LeadFunnel } from './components/lead-funnel'
import { LeadSources } from './components/lead-sources'
import { Panel } from './components/panel'
import {
  ActivityTimeline,
  OpenEscalationsWidget,
  RecentLeads,
  UpcomingAppointments,
} from './components/widgets'
import './dashboard.css'

// Recharts (~100 KB gz) solo se descarga al entrar al dashboard, en su propio chunk.
const DashboardCharts = lazy(() => import('./components/dashboard-charts'))
// Reportes por asesor y período (su propia carga; no pesa en el arranque del panel).
const AdvisorReports = lazy(() => import('./components/advisor-reports'))

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Buenos días'
  if (h < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

const rangeFmt = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })

/** "18 ago – 9 nov" a partir del lunes más antiguo de la serie de 12 semanas. */
function rangeLabel(firstWeek: string | undefined): string {
  if (!firstWeek) return 'Últimas 12 semanas'
  return `${rangeFmt.format(new Date(`${firstWeek}T12:00:00`))} – ${rangeFmt.format(new Date())}`
}

export function DashboardPage() {
  const session = useSession()
  const { can } = usePermissions()
  const firstName = session?.user.name.split(' ')[0] ?? ''

  const stats = useQuery(statsQueryOptions())
  const escalations = useQuery(openEscalationsQueryOptions())
  // Escalaciones nuevas en vivo: refrescan KPI y widget, con toast.
  const { status: live } = useEscalationsRealtime()
  const s = stats.data
  const loading = stats.isPending

  return (
    // El asistente IA ya no vive aquí: es la burbuja flotante del layout del panel.
    <div className="dash-viz @container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 sm:gap-5">
      <PageHeader
        eyebrow={session?.tenant.name}
        title={`${greeting()}, ${firstName}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 text-foreground text-xs shadow-xs">
              <CalendarRange className="size-3.5 text-primary" aria-hidden="true" />
              {rangeLabel(s?.trends.weeks[0])}
            </span>
            <span className="text-sm">
              {s ? `Actualizado ${formatRelative(s.generatedAt)}` : 'El pulso de tu inmobiliaria'}
            </span>
          </span>
        }
        actions={
          <>
            <LiveIndicator status={live} />
            <Button
              variant="outline"
              size="icon"
              onClick={() => void stats.refetch()}
              aria-label="Actualizar indicadores"
              disabled={stats.isFetching}
            >
              <RefreshCw className={stats.isFetching ? 'animate-spin' : undefined} />
            </Button>
            {can('properties:write') && (
              <Button asChild>
                <Link to="/properties/new">
                  <Plus />
                  Nueva propiedad
                </Link>
              </Button>
            )}
          </>
        }
      />

      {stats.isError && !s ? (
        <QueryErrorState error={stats.error} onRetry={() => void stats.refetch()} />
      ) : (
        <>
          <KpiGrid stats={s} loading={loading} />
          <SecondaryMetrics stats={s} loading={loading} />

          {s ? (
            <Suspense fallback={<DashboardChartsSkeleton />}>
              <DashboardCharts stats={s} />
            </Suspense>
          ) : (
            <DashboardChartsSkeleton />
          )}

          <m.div
            variants={staggerContainer(0.08, 0.1)}
            initial="hidden"
            animate="visible"
            className="grid gap-4 sm:gap-5"
          >
            {s ? (
              <LeadFunnel stats={s} />
            ) : (
              <Panel title="Embudo de leads">
                <div className="skeleton-surface h-28 rounded-xl opacity-60" />
              </Panel>
            )}
          </m.div>

          <m.div
            variants={staggerContainer(0.08, 0.1)}
            initial="hidden"
            animate="visible"
            className="reveal-on-scroll grid"
          >
            <Suspense fallback={null}>
              <AdvisorReports />
            </Suspense>
          </m.div>

          {/* Lo que piden los clientes y no hay en el inventario. */}
          <m.div
            variants={staggerContainer(0.08, 0.1)}
            initial="hidden"
            animate="visible"
            className="reveal-on-scroll grid"
          >
            <DemandPanel />
          </m.div>

          <m.div
            variants={staggerContainer(0.08, 0.1)}
            initial="hidden"
            animate="visible"
            className="reveal-on-scroll grid gap-4 @2xl:grid-cols-2 sm:gap-5"
          >
            <UpcomingAppointments items={s?.upcomingAppointments} loading={loading} />
            {s ? (
              <LeadSources bySource={s.leads.bySource} />
            ) : (
              <Panel title="Origen de los leads">
                <div className="skeleton-surface h-40 rounded-xl opacity-60" />
              </Panel>
            )}
            <RecentLeads items={s?.recentLeads} loading={loading} />
            <ActivityTimeline items={s?.recentActivity} loading={loading} />
          </m.div>

          <m.div
            variants={staggerContainer(0.08, 0.1)}
            initial="hidden"
            animate="visible"
            className="reveal-on-scroll grid"
          >
            <OpenEscalationsWidget
              items={escalations.data?.items}
              total={escalations.data?.total}
              loading={escalations.isPending}
            />
          </m.div>
        </>
      )}
    </div>
  )
}
