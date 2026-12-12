import {
  ESCALATION_STATUSES,
  type EscalationCategory,
  type EscalationPriority,
  type EscalationStatus,
} from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, FilterX, Inbox, Plus, SearchX } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { StatusFilter } from '@/components/shared/status-filter'
import { SEARCH_DEBOUNCE_MS } from '@/components/shared/use-debounced-value'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'
import { Button } from '@/components/ui/button'
import { DataToolbar, ToolbarLabel } from '@/components/ui/data-toolbar'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useSession } from '@/features/auth/session'
import { usePermissions } from '@/features/auth/use-permissions'
import type { EventBusStatus } from '@/lib/event-bus'
import {
  ESCALATION_CATEGORY_LABELS,
  ESCALATION_PRIORITY_LABELS,
  ESCALATION_STATUS_LABELS,
} from '@/lib/labels'
import { cn } from '@/lib/utils'
import {
  type EscalationFilters,
  escalationCountsQueryOptions,
  escalationListQueryOptions,
  teamQueryOptions,
} from './api'
import { EscalationRow, EscalationRowSkeleton } from './components/escalation-row'
import { NewEscalationDialog } from './components/new-escalation-dialog'
import { useEscalationsRealtime } from './use-escalations-realtime'

const ALL = '__all__'

type StatusTab = EscalationStatus | 'all'

const TAB_LABELS: Record<StatusTab, string> = {
  all: 'Todas',
  open: 'Abiertas',
  in_progress: 'En gestión',
  resolved: 'Resueltas',
  closed: 'Cerradas',
}

const TAB_DOTS: Record<EscalationStatus, string> = {
  open: 'bg-destructive',
  in_progress: 'bg-warning',
  resolved: 'bg-success',
  closed: 'bg-muted-foreground/60',
}

const EMPTY_COPY: Record<StatusTab, { title: string; description: string }> = {
  all: {
    title: 'Aún no hay escalaciones',
    description:
      'Cuando el Empleado IA necesite ayuda de una persona (negociación, queja, cliente que pide hablar con alguien) la conversación aparecerá aquí al instante.',
  },
  open: {
    title: 'No hay escalaciones abiertas',
    description:
      'El Empleado IA está resolviendo todo por su cuenta. Las nuevas aparecerán aquí al instante.',
  },
  in_progress: {
    title: 'Nada en gestión',
    description: 'Cuando alguien del equipo tome una escalación la verás en esta pestaña.',
  },
  resolved: {
    title: 'Sin escalaciones resueltas',
    description: 'Las escalaciones resueltas quedan aquí hasta que se cierren.',
  },
  closed: {
    title: 'Sin escalaciones cerradas',
    description: 'El historial cerrado aparecerá aquí.',
  },
}

export function LiveIndicator({ status }: { status: EventBusStatus }) {
  const live = status === 'open'
  const label = live
    ? 'En vivo'
    : status === 'reconnecting' || status === 'connecting'
      ? 'Conectando…'
      : 'Sin conexión en vivo'
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 font-medium text-xs shadow-xs"
      role="status"
    >
      <span className="relative flex size-2" aria-hidden="true">
        {live && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
        )}
        <span
          className={cn(
            'relative inline-flex size-2 rounded-full',
            live
              ? 'bg-success'
              : status === 'closed' || status === 'idle'
                ? 'bg-muted-foreground'
                : 'bg-warning',
          )}
        />
      </span>
      {label}
    </span>
  )
}

export function EscalationsPage({
  search,
  onSearchChange,
}: {
  search: EscalationFilters
  onSearchChange: (patch: Partial<EscalationFilters>) => void
}) {
  const session = useSession()
  const navigate = useNavigate()
  const { can } = usePermissions()
  const canManage = can('escalations:manage')
  const [creating, setCreating] = useState(false)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const { status: streamStatus } = useEscalationsRealtime({
    onCreated: (data) => {
      setFresh((prev) => new Set(prev).add(data.id))
      const t = setTimeout(() => {
        setFresh((prev) => {
          const next = new Set(prev)
          next.delete(data.id)
          return next
        })
        timers.current.delete(data.id)
      }, 8000)
      timers.current.set(data.id, t)
    },
  })

  useEffect(() => {
    const map = timers.current
    return () => {
      for (const t of map.values()) clearTimeout(t)
    }
  }, [])

  const { status: _status, page: _page, ...baseFilters } = search
  const list = useQuery(escalationListQueryOptions(search))
  const qc = useQueryClient()
  // La página siguiente ya está en caché al pulsar "Siguiente".
  usePrefetchNextPage(
    list.data?.page,
    list.data?.totalPages,
    (page) => qc.prefetchQuery(escalationListQueryOptions({ ...search, page })),
    JSON.stringify(baseFilters),
  )
  const counts = useQuery(escalationCountsQueryOptions(baseFilters))
  const team = useQuery(teamQueryOptions())

  // Opciones de inmueble a partir de lo ya cargado (no hay endpoint de facetas).
  const propertyOptions = useRef(new Map<string, string>())
  for (const item of list.data?.items ?? []) {
    if (item.property) {
      propertyOptions.current.set(
        item.property.id,
        item.property.propertyCode
          ? `${item.property.propertyCode} · ${item.property.title}`
          : item.property.title,
      )
    }
  }

  const hasFilters = Boolean(
    search.priority || search.category || search.assigned || search.propertyId || search.q,
  )
  const page = search.page ?? 1
  const totalPages = list.data?.totalPages ?? 0
  const items = list.data?.items ?? []
  const showSkeleton = list.isPending
  const tab: StatusTab = search.status ?? 'all'

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Escalaciones"
        description="Conversaciones que el Empleado IA pasó a tu equipo. Se actualizan en tiempo real."
        actions={<LiveIndicator status={streamStatus} />}
      />

      <StatusFilter
        label="Filtrar por estado"
        value={tab}
        onChange={(v) => onSearchChange({ status: v === 'all' ? undefined : v, page: undefined })}
        options={(['all', ...ESCALATION_STATUSES] as const).map((s) => ({
          value: s,
          label: TAB_LABELS[s],
          count: counts.data?.[s],
          dot: s === 'all' ? undefined : TAB_DOTS[s],
          alert: s === 'open' && (counts.data?.open ?? 0) > 0,
        }))}
      />

      <DataToolbar
        search={search.q ?? ''}
        onSearchChange={(q) => onSearchChange({ q: q || undefined, page: undefined })}
        searchPlaceholder="Buscar ticket, motivo o reportante…"
        debounceMs={SEARCH_DEBOUNCE_MS}
        filters={
          <>
            <Select
              value={search.priority ?? ALL}
              onValueChange={(v) =>
                onSearchChange({
                  priority: v === ALL ? undefined : (v as EscalationPriority),
                  page: undefined,
                })
              }
            >
              <SelectTrigger className="w-40" aria-label="Filtrar por prioridad">
                <SelectValue placeholder="Prioridad" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Toda prioridad</SelectItem>
                <SelectSeparator />
                {(['critical', 'high', 'normal'] as const).map((p) => (
                  <SelectItem key={p} value={p}>
                    {ESCALATION_PRIORITY_LABELS[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={search.category ?? ALL}
              onValueChange={(v) =>
                onSearchChange({
                  category: v === ALL ? undefined : (v as EscalationCategory),
                  page: undefined,
                })
              }
            >
              <SelectTrigger className="w-40" aria-label="Filtrar por categoría">
                <SelectValue placeholder="Categoría" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Toda categoría</SelectItem>
                <SelectSeparator />
                {Object.entries(ESCALATION_CATEGORY_LABELS).map(([k, label]) => (
                  <SelectItem key={k} value={k}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={search.assigned ?? ALL}
              onValueChange={(v) =>
                onSearchChange({ assigned: v === ALL ? undefined : v, page: undefined })
              }
            >
              <SelectTrigger className="w-40" aria-label="Filtrar por responsable">
                <SelectValue placeholder="Responsable" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Cualquiera</SelectItem>
                <SelectItem value="me">Asignadas a mí</SelectItem>
                <SelectItem value="unassigned">Sin asignar</SelectItem>
                {(team.data?.length ?? 0) > 0 && <SelectSeparator />}
                {team.data
                  ?.filter((u) => u.id !== session?.user.id)
                  .map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.fullName}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {propertyOptions.current.size > 0 && (
              <Select
                value={search.propertyId ?? ALL}
                onValueChange={(v) =>
                  onSearchChange({ propertyId: v === ALL ? undefined : v, page: undefined })
                }
              >
                <SelectTrigger className="w-48" aria-label="Filtrar por inmueble">
                  <SelectValue placeholder="Inmueble" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todo inmueble</SelectItem>
                  <SelectSeparator />
                  {[...propertyOptions.current.entries()].map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        }
        primary={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus />
              <ToolbarLabel>Nueva escalación</ToolbarLabel>
            </Button>
          )
        }
        actions={
          hasFilters && (
            <Button
              variant="ghost"
              onClick={() =>
                onSearchChange({
                  priority: undefined,
                  category: undefined,
                  assigned: undefined,
                  propertyId: undefined,
                  q: undefined,
                  page: undefined,
                })
              }
            >
              <FilterX />
              Limpiar
            </Button>
          )
        }
      />

      {list.isError && !list.data ? (
        <QueryErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : showSkeleton ? (
        <ul
          className="grid grid-cols-[minmax(0,1fr)] gap-3"
          aria-busy="true"
          aria-label="Cargando escalaciones"
        >
          {Array.from({ length: 5 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <EscalationRowSkeleton key={i} />
          ))}
        </ul>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed bg-card/50">
          {hasFilters ? (
            <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
                <p className="font-medium">Ninguna escalación coincide con los filtros</p>
                <p className="text-muted-foreground text-sm">Prueba con otros criterios.</p>
              </div>
            </m.div>
          ) : (
            <EmptyTab status={tab} />
          )}
        </div>
      ) : (
        <ul
          className={cn(
            'grid grid-cols-[minmax(0,1fr)] gap-3 transition-opacity duration-200',
            list.isPlaceholderData && 'opacity-60',
          )}
          aria-label={`Escalaciones: ${search.status ? ESCALATION_STATUS_LABELS[search.status] : 'todas'}`}
          aria-live="polite"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {items.map((item) => (
              <EscalationRow
                key={item.id}
                item={item}
                fresh={fresh.has(item.id)}
                showStatus={!search.status}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}

      {canManage && (
        <NewEscalationDialog
          open={creating}
          onOpenChange={setCreating}
          onCreated={(e) => void navigate({ to: '/escalations/$id', params: { id: e.id } })}
        />
      )}

      {totalPages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label="Paginación">
          <p className="text-muted-foreground text-sm">
            Página {page} de {totalPages} · {list.data?.total ?? 0} escalaciones
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => onSearchChange({ page: page - 1 > 1 ? page - 1 : undefined })}
            >
              <ChevronLeft />
              Anterior
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onSearchChange({ page: page + 1 })}
            >
              Siguiente
              <ChevronRight />
            </Button>
          </div>
        </nav>
      )}
    </div>
  )
}

function EmptyTab({ status }: { status: StatusTab }) {
  const copy = EMPTY_COPY[status]
  return (
    <m.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center gap-3 px-6 py-14 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-2xl border bg-card text-primary shadow-sm">
        <Inbox className="size-5" aria-hidden="true" />
      </span>
      <p className="font-semibold">{copy.title}</p>
      <p className="max-w-md text-muted-foreground text-sm">{copy.description}</p>
    </m.div>
  )
}
