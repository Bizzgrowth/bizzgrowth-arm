import { MONITOR_STEP_STATUSES, MONITOR_STEPS, type ProcessLog } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, CalendarRange, FileSearch, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { formatDateTime, formatPhone } from '@/components/shared/formatters'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { SEARCH_DEBOUNCE_MS } from '@/components/shared/use-debounced-value'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { DateField } from '@/components/ui/date-field'
import { EmptyState } from '@/components/ui/empty-state'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { TimeField } from '@/components/ui/time-field'
import { cn } from '@/lib/utils'
import {
  type MonitorStep,
  type MonitorStepStatus,
  type ProcessLogFilters,
  processLogsQuery,
  STEP_LABELS,
  STEP_STATUS_LABELS,
  statusLabel,
  statusVariant,
  stepLabel,
} from './api'
import { ProcessLogsTable } from './process-logs-table'

const ALL = '__all'

/** `datetime-local` (hora local) ↔ ISO. */
const localToIso = (v: string) => (v ? new Date(v).toISOString() : undefined)

/** Fecha + hora locales (`YYYY-MM-DDTHH:mm`) con nuestros selectores (sin `datetime-local`). */
function DateTimeFields({
  id,
  label,
  value,
  defaultTime,
  onChange,
}: {
  id: string
  label: string
  value: string
  defaultTime: string
  onChange: (value: string) => void
}) {
  const [date = '', time = ''] = value ? value.split('T') : []
  return (
    <div className="flex items-center gap-1.5">
      <DateField
        id={id}
        aria-label={`${label}: fecha`}
        value={date || undefined}
        onChange={(d) => onChange(d ? `${d}T${time || defaultTime}` : '')}
        className="h-9 w-[10.5rem] [&_[data-slot=date-field]]:h-9"
      />
      <TimeField
        aria-label={`${label}: hora`}
        value={time || undefined}
        disabled={!date}
        onChange={(t) => onChange(`${date}T${t}`)}
        className="h-9 w-[8.5rem]"
      />
    </div>
  )
}

function LogDetailSheet({
  log,
  onOpenChange,
}: {
  log: ProcessLog | null
  onOpenChange: (open: boolean) => void
}) {
  const json =
    log?.details === null || log?.details === undefined
      ? null
      : JSON.stringify(log.details, null, 2)
  return (
    <Sheet open={log !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full max-w-lg overflow-y-auto sm:max-w-lg">
        {log && (
          <>
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(log.status)}>{statusLabel(log.status)}</Badge>
                <span className="text-muted-foreground text-xs">
                  {formatDateTime(log.loggedAt)}
                </span>
              </div>
              <SheetTitle>{stepLabel(log.step)}</SheetTitle>
              <SheetDescription>Detalle del paso del pipeline de mensajes.</SheetDescription>
            </SheetHeader>
            <dl className="grid grid-cols-2 gap-4 px-5 text-sm">
              <div className="grid gap-1">
                <dt className="text-muted-foreground text-xs">Duración</dt>
                <dd className="font-medium tabular-nums">
                  {log.durationMs === null ? '—' : `${log.durationMs} ms`}
                </dd>
              </div>
              <div className="grid gap-1">
                <dt className="text-muted-foreground text-xs">Teléfono</dt>
                <dd className="font-medium tabular-nums">{formatPhone(log.phone)}</dd>
              </div>
              <div className="col-span-2 grid gap-1">
                <dt className="text-muted-foreground text-xs">ID del mensaje de WhatsApp</dt>
                <dd className="flex items-center gap-2">
                  <code className="truncate rounded bg-muted px-1.5 py-0.5 text-xs">
                    {log.whatsappMsgId ?? '—'}
                  </code>
                  {log.whatsappMsgId && (
                    <CopyButton value={log.whatsappMsgId} label="Copiar ID" variant="ghost" />
                  )}
                </dd>
              </div>
              {log.leadId && (
                <div className="col-span-2">
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/leads/$id" params={{ id: log.leadId }}>
                      Ver lead
                      <ArrowUpRight />
                    </Link>
                  </Button>
                </div>
              )}
            </dl>
            <div className="grid gap-2 px-5 pb-5">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-sm">Detalles</h3>
                {json && <CopyButton value={json} label="Copiar JSON" variant="ghost" />}
              </div>
              {json ? (
                <pre className="max-h-[50dvh] overflow-auto rounded-xl border bg-muted/50 p-4 font-mono text-xs leading-relaxed">
                  {json}
                </pre>
              ) : (
                <p className="text-muted-foreground text-sm">Este paso no registró detalles.</p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function FilterSelect<T extends string>({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string
  allLabel: string
  value: T | undefined
  options: Record<T, string>
  onChange: (v: T | undefined) => void
}) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : (v as T))}>
      <SelectTrigger className="w-[11rem]" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {(Object.keys(options) as T[]).map((k) => (
          <SelectItem key={k} value={k}>
            {options[k]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Filtros de los registros que viven en la URL (`?tab=logs&phone=&step=&status=`). */
export interface LogSearch {
  phone?: unknown
  step?: unknown
  status?: unknown
}

const isStep = (v: unknown): v is MonitorStep => (MONITOR_STEPS as readonly unknown[]).includes(v)
const isStatus = (v: unknown): v is MonitorStepStatus =>
  (MONITOR_STEP_STATUSES as readonly unknown[]).includes(v)
/** Teléfono de la URL (el router convierte `?phone=300…` en número). */
const phoneOf = (v: unknown) => {
  const s = typeof v === 'number' ? String(v) : v
  return typeof s === 'string' && /^[+\d ()-]{1,30}$/.test(s) ? s : undefined
}

/** Registros del pipeline (`monitor_process_logs`) con filtros y detalle en panel lateral. */
export function ProcessLogsPanel({
  autoRefresh,
  search,
  onSearchChange,
}: {
  autoRefresh: boolean
  /** Teléfono, paso y estado desde la URL; sin `onSearchChange` viven en el estado local. */
  search?: LogSearch
  onSearchChange?: (search: LogSearch) => void
}) {
  const [localSearch, setLocalSearch] = useState<LogSearch>({})
  const [range, setRange] = useState<Pick<ProcessLogFilters, 'from' | 'to'>>({})
  const current = onSearchChange ? (search ?? {}) : localSearch
  const filters: ProcessLogFilters = {
    phone: phoneOf(current.phone),
    step: isStep(current.step) ? current.step : undefined,
    status: isStatus(current.status) ? current.status : undefined,
    ...range,
  }
  const setFilters = (update: (f: ProcessLogFilters) => ProcessLogFilters) => {
    const next = update(filters)
    setRange({ from: next.from, to: next.to })
    const s: LogSearch = { phone: next.phone, step: next.step, status: next.status }
    if (onSearchChange) onSearchChange(s)
    else setLocalSearch(s)
  }
  const [fromLocal, setFromLocal] = useState('')
  const [toLocal, setToLocal] = useState('')
  const [selected, setSelected] = useState<ProcessLog | null>(null)
  const fromId = useId()
  const toId = useId()
  const logs = useQuery(processLogsQuery(filters, autoRefresh))

  const stepOptions = Object.fromEntries(MONITOR_STEPS.map((s) => [s, STEP_LABELS[s]])) as Record<
    MonitorStep,
    string
  >
  const statusOptions = Object.fromEntries(
    MONITOR_STEP_STATUSES.map((s) => [s, STEP_STATUS_LABELS[s]]),
  ) as Record<MonitorStepStatus, string>

  const hasFilters = Object.values(filters).some(Boolean)
  const shortDateTime = (v: string) => {
    const [d = '', t = ''] = v.split('T')
    const [, mm = '', dd = ''] = d.split('-')
    return `${dd}/${mm}${t ? ` ${t}` : ''}`
  }
  const rangeLabel =
    fromLocal && toLocal
      ? `${shortDateTime(fromLocal)} – ${shortDateTime(toLocal)}`
      : fromLocal
        ? `Desde ${shortDateTime(fromLocal)}`
        : toLocal
          ? `Hasta ${shortDateTime(toLocal)}`
          : 'Cualquier fecha'
  const reset = () => {
    setFilters(() => ({}))
    setFromLocal('')
    setToLocal('')
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <DataToolbar
        search={filters.phone ?? ''}
        onSearchChange={(phone) => setFilters((f) => ({ ...f, phone: phone || undefined }))}
        searchPlaceholder="Filtrar por teléfono…"
        debounceMs={SEARCH_DEBOUNCE_MS}
        filters={
          <>
            <FilterSelect
              label="Paso"
              allLabel="Todos los pasos"
              value={filters.step}
              options={stepOptions}
              onChange={(step) => setFilters((f) => ({ ...f, step }))}
            />
            <FilterSelect
              label="Estado"
              allLabel="Todos los estados"
              value={filters.status}
              options={statusOptions}
              onChange={(status) => setFilters((f) => ({ ...f, status }))}
            />
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    'w-[13rem] justify-start font-normal',
                    (fromLocal || toLocal) && 'border-primary/40',
                  )}
                  aria-label={`Rango de fechas: ${rangeLabel}`}
                >
                  <CalendarRange className="text-muted-foreground" />
                  <span className="truncate">{rangeLabel}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="grid w-auto gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor={fromId} className="text-muted-foreground text-xs">
                    Desde
                  </Label>
                  <DateTimeFields
                    id={fromId}
                    label="Desde"
                    value={fromLocal}
                    defaultTime="00:00"
                    onChange={(v) => {
                      setFromLocal(v)
                      setFilters((f) => ({ ...f, from: localToIso(v) }))
                    }}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={toId} className="text-muted-foreground text-xs">
                    Hasta
                  </Label>
                  <DateTimeFields
                    id={toId}
                    label="Hasta"
                    value={toLocal}
                    defaultTime="23:45"
                    onChange={(v) => {
                      setToLocal(v)
                      setFilters((f) => ({ ...f, to: localToIso(v) }))
                    }}
                  />
                </div>
              </PopoverContent>
            </Popover>
          </>
        }
        actions={
          hasFilters ? (
            <Button variant="ghost" onClick={reset}>
              <RotateCcw />
              Limpiar
            </Button>
          ) : undefined
        }
        footer={
          logs.data && (
            <p className="text-right text-muted-foreground text-xs" aria-live="polite">
              {logs.data.length} registros{logs.isFetching ? ' · actualizando…' : ''}
            </p>
          )
        }
      />
      <Card className="gap-0 py-0">
        {logs.isPending ? (
          <div className="grid gap-2 p-4">
            {Array.from({ length: 8 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : logs.isError ? (
          <QueryErrorState error={logs.error} onRetry={() => void logs.refetch()} />
        ) : logs.data.length === 0 ? (
          <EmptyState
            icon={FileSearch}
            title={hasFilters ? 'Sin registros con esos filtros' : 'Aún no hay registros'}
            description={
              hasFilters
                ? 'Amplía el rango de fechas o quita algún filtro.'
                : 'Cada mensaje de WhatsApp que procese el Empleado IA deja aquí su recorrido paso a paso.'
            }
            actions={
              hasFilters ? (
                <Button variant="outline" onClick={reset}>
                  Limpiar filtros
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ProcessLogsTable logs={logs.data} onSelect={setSelected} />
        )}
      </Card>
      <LogDetailSheet log={selected} onOpenChange={(o) => !o && setSelected(null)} />
    </div>
  )
}
