import { APPOINTMENT_STATUSES, type AppointmentStatus } from '@inmobiliaria/contracts'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useAssignableTeam } from '@/features/properties/team'
import { cn } from '@/lib/utils'
import type { AppointmentSearch } from '../search'
import { STATUS_DOT, STATUS_LABELS } from '../status'

const ALL = '__all__'

/** ¿Hay algún filtro de citas activo? (para mostrar "Limpiar"). */
export function hasAppointmentFilters(search: AppointmentSearch, showDates: boolean): boolean {
  return (
    (search.status?.length ?? 0) > 0 ||
    !!search.agent ||
    (showDates && (!!search.from || !!search.to))
  )
}

/** Botón "Limpiar" de los filtros de citas (va en las acciones de la barra). */
export function ClearAppointmentFilters({
  onChange,
}: {
  onChange: (patch: Partial<AppointmentSearch>) => void
}) {
  return (
    <Button
      variant="ghost"
      onClick={() =>
        onChange({
          status: undefined,
          agent: undefined,
          from: undefined,
          to: undefined,
          page: undefined,
        })
      }
    >
      <RotateCcw />
      Limpiar
    </Button>
  )
}

/**
 * Filtros de citas sincronizados con la URL: estados (varios), asesor (A-3: ver las citas de
 * cada asesor, las propias o sin asignar) y rango de fechas (solo en la lista). Devuelve los
 * controles sueltos para el espacio de filtros de `DataToolbar`.
 */
export function AppointmentFilters({
  search,
  onChange,
  showDates,
}: {
  search: AppointmentSearch
  onChange: (patch: Partial<AppointmentSearch>) => void
  showDates: boolean
}) {
  const { members } = useAssignableTeam()
  const statuses = search.status ?? []

  const toggleStatus = (s: AppointmentStatus, checked: boolean) => {
    const next = checked ? [...statuses, s] : statuses.filter((x) => x !== s)
    onChange({ status: next.length ? next : undefined, page: undefined })
  }

  const statusLabel =
    statuses.length === 0
      ? 'Todos los estados'
      : statuses.length === 1 && statuses[0]
        ? STATUS_LABELS[statuses[0]]
        : `${statuses.length} estados`

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className={cn(
              'h-10 w-[11rem] justify-between font-normal',
              statuses.length && 'border-primary/40',
            )}
          >
            {statusLabel}
            <ChevronDown className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel>Estado de la cita</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {APPOINTMENT_STATUSES.map((s) => (
            <DropdownMenuCheckboxItem
              key={s}
              checked={statuses.includes(s)}
              onCheckedChange={(c) => toggleStatus(s, c === true)}
              onSelect={(e) => e.preventDefault()}
            >
              <span className={cn('size-2 rounded-full', STATUS_DOT[s])} aria-hidden="true" />
              {STATUS_LABELS[s]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Select
        value={search.agent ?? ALL}
        onValueChange={(v) => onChange({ agent: v === ALL ? undefined : v, page: undefined })}
      >
        <SelectTrigger className="w-[11.5rem]" aria-label="Asesor">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todos los asesores</SelectItem>
          <SelectItem value="me">Mis citas</SelectItem>
          <SelectItem value="unassigned">Sin asignar</SelectItem>
          {members.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {m.fullName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {showDates && (
        <fieldset className="m-0 flex min-w-68! items-center gap-1.5 border-0 p-0">
          <legend className="sr-only">Rango de fechas</legend>
          <DateField
            aria-label="Desde"
            placeholder="Desde"
            value={search.from}
            max={search.to}
            onChange={(v) => onChange({ from: v, page: undefined })}
            className="min-w-0 flex-1 @4xl:w-[10rem] @4xl:flex-none"
          />
          <span className="text-muted-foreground text-sm" aria-hidden="true">
            –
          </span>
          <DateField
            aria-label="Hasta"
            placeholder="Hasta"
            value={search.to}
            min={search.from}
            onChange={(v) => onChange({ to: v, page: undefined })}
            className="min-w-0 flex-1 @4xl:w-[10rem] @4xl:flex-none"
          />
        </fieldset>
      )}
    </>
  )
}
