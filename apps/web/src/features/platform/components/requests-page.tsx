import type { PartnerRequestSummary, PlatformRequestStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Inbox, MapPin, NotebookPen, SearchX } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { formatRelative } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { StatusFilter } from '@/components/shared/status-filter'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { platformOverviewQuery, requestListQuery } from '../api'
import {
  PROPERTY_RANGE_LABELS,
  REQUEST_STATUS_BADGE,
  REQUEST_STATUS_DOT,
  REQUEST_STATUS_LABELS,
} from '../labels'
import type { RequestSearch } from '../search'
import { useRequestActions } from '../use-platform-row-actions'
import { RequestSheet } from './request-sheet'

type Filter = PlatformRequestStatus | 'all'
const ORDER: readonly PlatformRequestStatus[] = ['new', 'contacted', 'approved', 'rejected']

/** Solicitudes de inmobiliarias (formulario público "Publica con nosotros"). */
export function RequestsPage() {
  const search = useSearch({ from: '/_app/plataforma/solicitudes' })
  const navigate = useNavigate({ from: '/plataforma/solicitudes' })
  const overview = useQuery(platformOverviewQuery).data
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    requestListQuery(search),
  )

  const setSearch = (patch: Partial<RequestSearch>, resetPage = true) =>
    void navigate({
      search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }),
      replace: true,
      resetScroll: false,
    })

  const counts = overview?.requests
  const total = counts ? ORDER.reduce((n, s) => n + counts[s], 0) : undefined
  const filterOptions = [
    { value: 'all' as Filter, label: 'Todas', count: total },
    ...ORDER.map((s) => ({
      value: s as Filter,
      label: `${REQUEST_STATUS_LABELS[s]}s`,
      count: counts?.[s],
      dot: REQUEST_STATUS_DOT[s],
      alert: s === 'new' && (counts?.new ?? 0) > 0,
    })),
  ]
  const filtered = !!(search.q || search.status)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Consola de plataforma"
        title="Solicitudes de inmobiliarias"
        description="Quienes llenaron “Publica tus inmuebles con nosotros”. Revisa, contacta, acuerda el servicio y crea su cuenta: el administrador recibe una invitación y define su propia contraseña."
      />

      <DataToolbar
        search={search.q ?? ''}
        onSearchChange={(q) => setSearch({ q: q || undefined })}
        searchPlaceholder="Buscar empresa, contacto, correo, NIT…"
        footer={
          <StatusFilter
            label="Filtrar por estado"
            value={search.status ?? 'all'}
            options={filterOptions}
            onChange={(v) => setSearch({ status: v === 'all' ? undefined : v })}
          />
        }
      />

      {isError ? (
        <Card className="py-0">
          <EmptyState
            icon={SearchX}
            title="No se pudieron cargar las solicitudes"
            description={error.message}
            actions={
              <Button variant="outline" onClick={() => void refetch()}>
                Reintentar
              </Button>
            }
          />
        </Card>
      ) : isPending ? (
        <Card className="gap-0 divide-y overflow-hidden py-0" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <div key={i} className="flex items-center gap-4 px-4 py-4 sm:px-5">
              <div className="grid flex-1 gap-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3.5 w-1/2" />
              </div>
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
          ))}
        </Card>
      ) : data.items.length === 0 ? (
        <Card className="py-0">
          {filtered ? (
            <EmptyState
              icon={SearchX}
              title="Sin coincidencias"
              description="Ninguna solicitud coincide con la búsqueda o el estado elegido."
              actions={
                <Button
                  variant="outline"
                  onClick={() => setSearch({ q: undefined, status: undefined })}
                >
                  Limpiar filtros
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Inbox}
              title="Aún no hay solicitudes"
              description="Cuando una inmobiliaria llene el formulario del portal, aparecerá aquí para revisarla."
            />
          )}
        </Card>
      ) : (
        <Card
          className={cn(
            'gap-0 overflow-hidden py-0 transition-opacity duration-200',
            isPlaceholderData && 'opacity-60',
          )}
          aria-busy={isPlaceholderData || undefined}
        >
          <ul className="divide-y" aria-label="Solicitudes">
            <AnimatePresence initial={false}>
              {data.items.map((r) => (
                <RequestRow key={r.id} request={r} onOpen={() => setSearch({ id: r.id }, false)} />
              ))}
            </AnimatePresence>
          </ul>
        </Card>
      )}

      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="solicitudes"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined }, false)}
        />
      )}

      <RequestSheet
        id={search.id}
        onClose={() => setSearch({ id: undefined }, false)}
        onOpenTenant={(tenantId) =>
          void navigate({ to: '/plataforma/inmobiliarias', search: { id: tenantId } })
        }
      />
    </div>
  )
}

function RequestRow({
  request: r,
  onOpen,
}: {
  request: PartnerRequestSummary
  onOpen: () => void
}) {
  const entries = useRequestActions(r, onOpen)
  return (
    <ActionContextMenu entries={entries}>
      <m.li
        layout="position"
        variants={listItem}
        initial="hidden"
        animate="visible"
        exit="exit"
        className="relative"
      >
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3.5 pr-14 pl-4 text-left outline-none sm:pl-5',
            'md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_7rem]',
            'transition-colors duration-150 hover:bg-accent/50 focus-visible:bg-accent/60',
          )}
        >
          <span className="grid min-w-0 gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              {r.status === 'new' && (
                <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              )}
              <span className="truncate font-semibold">{r.companyName}</span>
              {r.hasNotes && (
                <NotebookPen
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-label="Tiene notas internas"
                />
              )}
            </span>
            <span className="truncate text-muted-foreground text-sm">
              {r.contactName} · {r.email}
            </span>
          </span>
          <span className="row-span-2 self-center md:hidden">
            <Badge variant={REQUEST_STATUS_BADGE[r.status]}>
              {REQUEST_STATUS_LABELS[r.status]}
            </Badge>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
            <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{r.cities}</span>
          </span>
          <span className="hidden min-w-0 truncate text-muted-foreground text-sm md:block">
            {PROPERTY_RANGE_LABELS[r.propertyRange] ?? r.propertyRange}
            <span className="block text-xs">{formatRelative(r.createdAt)}</span>
          </span>
          <span className="hidden md:block">
            <Badge variant={REQUEST_STATUS_BADGE[r.status]}>
              {REQUEST_STATUS_LABELS[r.status]}
            </Badge>
          </span>
        </button>
        <RowActionsMenu
          entries={entries}
          label={`Acciones de ${r.companyName}`}
          className="absolute top-1/2 right-3 -translate-y-1/2 sm:right-4"
        />
      </m.li>
    </ActionContextMenu>
  )
}
