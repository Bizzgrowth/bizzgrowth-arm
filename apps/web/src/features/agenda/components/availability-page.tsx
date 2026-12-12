import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { AlertTriangle, House } from 'lucide-react'
import { m } from 'motion/react'
import { useMemo, useState } from 'react'
import { EntityPicker, type PickerOption } from '@/components/shared/entity-picker'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { useContractPermission } from '@/components/shared/use-contract-permission'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { AppointmentsNav } from '@/features/appointments/components/appointments-nav'
import { usePropertyOptions } from '@/features/properties/queries'
import { useAssignableTeam } from '@/features/properties/team'
import { staggerContainer } from '@/motion/presets'
import { agendaPreviewQuery } from '../api'
import { AgendaDayCard } from './agenda-day-card'
import { AgendaLayers } from './agenda-layers'

const route = getRouteApi('/_app/appointments/availability')
const ANY = '__any__'

/**
 * «¿Cuándo se pueden agendar visitas?»: el resultado COMBINADO de todas las capas de la
 * agenda, día por día, con la misma regla que usa el asistente. Filtros en la URL.
 */
export function AvailabilityPage() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const can = useContractPermission()
  const [propertySearch, setPropertySearch] = useState('')
  const [propertyLabel, setPropertyLabel] = useState<string | undefined>()
  const properties = usePropertyOptions(propertySearch)
  const team = useAssignableTeam()
  const query = useQuery({
    ...agendaPreviewQuery({
      propertyId: search.propertyId,
      assignedTo: search.advisor,
      days: 14,
    }),
    placeholderData: keepPreviousData,
  })

  const options: PickerOption[] = useMemo(
    () =>
      (properties.data ?? []).map((p) => ({
        value: p.id,
        label: p.propertyCode ? `${p.propertyCode} · ${p.title}` : p.title,
        description: [p.zone, p.city].filter(Boolean).join(', '),
        leading: <House className="size-4 text-muted-foreground" aria-hidden="true" />,
      })),
    [properties.data],
  )
  const update = (patch: { propertyId?: string; advisor?: string }) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false })

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="¿Cuándo se pueden agendar visitas?"
        description="Lo que el Empleado IA ofrecería hoy, día por día: horario del equipo, de cada asesor y del inmueble, fechas especiales y citas ya agendadas."
      />
      <AppointmentsNav />
      <DataToolbar
        label="Filtros de disponibilidad"
        filters={
          <>
            <div className="w-full min-w-0 sm:w-80">
              <EntityPicker
                title="Elegir inmueble"
                placeholder="Cualquier inmueble"
                searchPlaceholder="Buscar por código, título o barrio"
                emptyText="Sin inmuebles con ese criterio"
                value={search.propertyId ?? null}
                selectedLabel={propertyLabel}
                onChange={(value, option) => {
                  setPropertyLabel(option?.label)
                  update({ propertyId: value ?? undefined })
                }}
                options={options}
                search={propertySearch}
                onSearchChange={setPropertySearch}
                loading={properties.isFetching}
                clearable
              />
            </div>
            <Select
              value={search.advisor ?? ANY}
              onValueChange={(v) => update({ advisor: v === ANY ? undefined : v })}
            >
              <SelectTrigger className="w-full sm:w-56" aria-label="Asesor">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Cualquier asesor</SelectItem>
                {team.members.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      />

      {query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !query.data ? (
        <div
          className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
          role="status"
          aria-label="Cargando"
        >
          <div className="grid gap-3">
            {Array.from({ length: 5 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
              <Skeleton key={i} className="h-24 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid gap-3">
            {!query.data.schedulingEnabled && (
              <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                El agendamiento del Empleado IA está apagado: no ofrecerá estas horas hasta que lo
                actives en el módulo Empleado IA.
              </p>
            )}
            <m.ul
              key={`${search.propertyId ?? ''}-${search.advisor ?? ''}`}
              className="grid gap-3"
              variants={staggerContainer(0.03)}
              initial="hidden"
              animate="visible"
              aria-label="Días"
            >
              {query.data.days.map((d) => (
                <AgendaDayCard key={d.date} day={d} />
              ))}
            </m.ul>
          </div>
          <div className="lg:sticky lg:top-4">
            <AgendaLayers
              data={query.data}
              canSettings={can('settings:read')}
              canAssistant={can('assistant:configure')}
            />
          </div>
        </div>
      )}
    </div>
  )
}
