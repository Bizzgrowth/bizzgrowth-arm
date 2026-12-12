import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { CalendarDays, List, Plus } from 'lucide-react'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'
import { Button } from '@/components/ui/button'
import { DataToolbar, ToolbarLabel } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { usePermissions } from '@/features/auth/use-permissions'
import { SkeletonSwap } from '@/motion/skeleton-swap'
import { todayYmd, visibleRange } from '../datetime'
import { appointmentCalendarQuery, appointmentListQuery } from '../queries'
import type { AppointmentSearch, AppointmentWhen } from '../search'
import { AppointmentCalendar } from './appointment-calendar'
import {
  AppointmentFilters,
  ClearAppointmentFilters,
  hasAppointmentFilters,
} from './appointment-filters'
import { AppointmentList, AppointmentListSkeleton } from './appointment-list'
import { AppointmentsNav } from './appointments-nav'
import { PendingOutcomeNotice } from './pending-outcome-notice'

const route = getRouteApi('/_app/appointments/')

export function AppointmentsPage() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const { can } = usePermissions()
  const view = search.view ?? 'list'

  const update = (patch: Partial<AppointmentSearch>) =>
    void navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: false,
    })

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Citas" description="Visitas agendadas por el Empleado IA y tu equipo." />
      {/* Citas · Disponibilidad · Agenda de visitas (antes botón y pestaña de Configuración). */}
      <AppointmentsNav />

      <DataToolbar
        label="Herramientas de citas"
        filters={
          <AppointmentFilters search={search} onChange={update} showDates={view === 'list'} />
        }
        actions={
          hasAppointmentFilters(search, view === 'list') && (
            <ClearAppointmentFilters onChange={update} />
          )
        }
        view={
          <SegmentedControl
            label="Vista"
            value={view}
            onChange={(v) => update({ view: v === 'list' ? undefined : v, page: undefined })}
            options={[
              { value: 'list', label: 'Lista', icon: List, iconOnly: true },
              { value: 'calendar', label: 'Calendario', icon: CalendarDays, iconOnly: true },
            ]}
          />
        }
        primary={
          can('appointments:write') && (
            <Button asChild>
              <Link to="/appointments/new">
                <Plus />
                <ToolbarLabel>Nueva cita</ToolbarLabel>
              </Link>
            </Button>
          )
        }
      />

      {view === 'list' && can('appointments:write') && (
        <PendingOutcomeNotice search={search} onFilter={update} />
      )}

      {view === 'list' ? (
        <ListView
          search={search}
          onPage={(page) => update({ page: page > 1 ? page : undefined })}
          onWhen={(when) => update({ when, page: undefined })}
        />
      ) : (
        <CalendarView search={search} onNavigate={update} />
      )}
    </div>
  )
}

const WHEN_OPTIONS = [
  { value: 'upcoming', label: 'Próximas' },
  { value: 'past', label: 'Anteriores' },
  { value: 'all', label: 'Todas' },
] as const
type WhenOption = (typeof WHEN_OPTIONS)[number]['value']

const EMPTY_WHEN: Record<WhenOption, { title: string; description: string }> = {
  upcoming: {
    title: 'No hay citas próximas',
    description: 'Las visitas que agenden el Empleado IA o tu equipo desde hoy aparecerán aquí.',
  },
  past: {
    title: 'Aún no hay citas anteriores',
    description: 'Aquí verás el historial de visitas.',
  },
  all: {
    title: 'Aún no hay citas',
    description: 'Cuando el Empleado IA o tu equipo agenden visitas aparecerán aquí.',
  },
}

function ListView({
  search,
  onPage,
  onWhen,
}: {
  search: AppointmentSearch
  onPage: (p: number) => void
  onWhen: (when: AppointmentWhen | undefined) => void
}) {
  const { can } = usePermissions()
  const qc = useQueryClient()
  const query = useQuery(appointmentListQuery(search))
  const data = query.data
  const filtered = !!(search.status || search.agent || search.from || search.to)
  // Con un rango elegido a mano el selector no aplica (el rango manda).
  const customRange = !!(search.from || search.to)
  const when: WhenOption = search.when ?? 'upcoming'
  // La página siguiente ya está en caché al pulsar "Siguiente".
  usePrefetchNextPage(
    data?.page,
    data?.totalPages,
    (page) => qc.prefetchQuery(appointmentListQuery({ ...search, page })),
    JSON.stringify({ ...search, page: undefined }),
  )

  if (query.isError && !data) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="No pudimos cargar las citas"
        description={query.error.message}
        actions={<Button onClick={() => void query.refetch()}>Reintentar</Button>}
      />
    )
  }

  const empty = EMPTY_WHEN[customRange ? 'all' : when]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {!customRange && (
        <SegmentedControl
          label="Qué citas mostrar"
          className="justify-self-start"
          value={when}
          onChange={(v) => onWhen(v === 'upcoming' ? undefined : v)}
          options={[...WHEN_OPTIONS]}
        />
      )}
      <SkeletonSwap loading={query.isPending} skeleton={<AppointmentListSkeleton />}>
        {data && data.items.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title={filtered ? 'Ninguna cita coincide con los filtros' : empty.title}
            description={
              filtered ? 'Prueba con otro estado, asesor o rango de fechas.' : empty.description
            }
            actions={
              !filtered &&
              when !== 'past' &&
              can('appointments:write') && (
                <Button asChild>
                  <Link to="/appointments/new">
                    <Plus />
                    Agendar una cita
                  </Link>
                </Button>
              )
            }
          />
        ) : (
          <div
            className={
              query.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'
            }
          >
            {data && <AppointmentList items={data.items} />}
            {data && (
              <PaginationBar
                className="mt-6"
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                totalPages={data.totalPages}
                onPageChange={onPage}
                noun="citas"
              />
            )}
          </div>
        )}
      </SkeletonSwap>
    </div>
  )
}

function CalendarView({
  search,
  onNavigate,
}: {
  search: AppointmentSearch
  onNavigate: (patch: Partial<AppointmentSearch>) => void
}) {
  const mode = search.mode ?? 'month'
  const date = search.date ?? todayYmd()
  const range = visibleRange(mode, date)
  const query = useQuery(
    appointmentCalendarQuery({
      ...range,
      assignedTo: search.agent,
      status: search.status?.join(','),
    }),
  )
  const items = query.data ?? []

  return (
    <AppointmentCalendar
      mode={mode}
      date={date}
      items={items}
      loading={query.isPending}
      onNavigate={(next) =>
        onNavigate({
          date: next.date ?? search.date,
          mode: (next.mode ?? mode) === 'week' ? 'week' : undefined,
        })
      }
    />
  )
}
