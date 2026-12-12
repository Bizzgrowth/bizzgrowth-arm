import type { LeadChannel, LeadSource, LeadStatus } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { FilterX, Plus, RefreshCw, SearchX, Users } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { SortSelect, ViewToggle } from '@/components/shared/list-controls'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { StatusFilter, type StatusFilterOption } from '@/components/shared/status-filter'
import { SEARCH_DEBOUNCE_MS } from '@/components/shared/use-debounced-value'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataToolbar, ToolbarLabel } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { usePermissions } from '@/features/auth/use-permissions'
import { CHANNEL_LABEL, ChannelGlyph } from '@/features/channels/channel-icon'
import { ImportButton } from '@/features/imports/components/import-button'
import { useAssignableTeam } from '@/features/properties/team'
import { useEventBus } from '@/lib/event-bus'
import { cn } from '@/lib/utils'
import { fade } from '@/motion/presets'
import { SOURCE_LABEL, STATUS_DOT, STATUS_LABEL } from '../labels'
import { leadKeys, leadListQuery, leadStatusCountsQuery } from '../queries'
import {
  LEAD_CHANNELS,
  LEAD_SORT_OPTIONS,
  LEAD_STATUS_ORDER,
  type LeadSearch,
  type LeadSort,
  leadSortPatch,
  leadSortValue,
} from '../search'
import { LeadCard, LeadCardSkeleton } from './lead-card'
import { LeadExportButton } from './lead-export-button'
import { LeadReviewFilterChip, LeadReviewNotice } from './lead-review-notice'
import { LeadTable, LeadTableSkeleton } from './lead-table'

const route = getRouteApi('/_app/leads/')

const ALL = '__all__'

/**
 * Leads: filtro por estado (chips con conteo), barra de herramientas común y dos vistas
 * (tarjetas por defecto y lista). Todo vive en la URL: `?status=&q=&source=&assigned=&sort=
 * &order=&view=table&page=`.
 */
export function LeadsPage() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const { can } = usePermissions()
  const canWrite = can('leads:write')
  const qc = useQueryClient()
  const view = search.view ?? 'grid'

  const setSearch = (patch: Partial<LeadSearch>, resetPage = true) =>
    void navigate({
      search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }),
      replace: true,
      resetScroll: false,
    })

  // Leads nuevos o cambios de estado del bot u otros usuarios → refresco de listado y conteos.
  useEventBus({
    events: ['lead.created', 'lead.updated'],
    onEvent: () => {
      void qc.invalidateQueries({ queryKey: leadKeys.lists() })
      void qc.invalidateQueries({ queryKey: leadKeys.counts() })
    },
  })

  const counts = useQuery(leadStatusCountsQuery(search))
  const statusOptions: StatusFilterOption<LeadStatus | 'all'>[] = [
    { value: 'all', label: 'Todos', count: counts.data?.all },
    ...LEAD_STATUS_ORDER.map((s) => ({
      value: s,
      label: STATUS_LABEL[s],
      count: counts.data?.[s],
      dot: STATUS_DOT[s],
    })),
  ]

  const filtered = !!(
    search.q ||
    search.assigned ||
    search.source ||
    search.channel ||
    search.verification ||
    search.review
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Leads"
        description="Clientes potenciales que llegan por WhatsApp, Instagram, Messenger, la web u otros canales. Filtra por estado y cámbialo desde cada tarjeta o fila."
        actions={
          <>
            <LeadExportButton search={search} />
            <ImportButton entity="leads" />
          </>
        }
      />

      <div className="grid gap-4">
        <LeadReviewNotice search={search} onFilter={setSearch} />
        <StatusFilter
          label="Filtrar por estado"
          value={search.status ?? 'all'}
          onChange={(v) => setSearch({ status: v === 'all' ? undefined : v })}
          options={statusOptions}
        />
        <DataToolbar
          search={search.q ?? ''}
          onSearchChange={(q) => setSearch({ q: q || undefined })}
          searchPlaceholder="Buscar por nombre, teléfono, @usuario o correo…"
          debounceMs={SEARCH_DEBOUNCE_MS}
          filters={<LeadFilters search={search} onChange={setSearch} />}
          footer={<LeadReviewFilterChip search={search} onChange={setSearch} />}
          actions={
            filtered && (
              <Button
                variant="ghost"
                onClick={() =>
                  setSearch({
                    q: undefined,
                    assigned: undefined,
                    source: undefined,
                    channel: undefined,
                    verification: undefined,
                    review: undefined,
                  })
                }
              >
                <FilterX />
                Limpiar
              </Button>
            )
          }
          sort={
            <SortSelect
              value={leadSortValue(search)}
              options={LEAD_SORT_OPTIONS}
              onChange={(v) => setSearch(leadSortPatch(v))}
            />
          }
          view={
            <ViewToggle
              value={view}
              onChange={(v) => setSearch({ view: v === 'table' ? 'table' : undefined }, false)}
            />
          }
          primary={
            canWrite && (
              <Button asChild>
                <Link to="/leads/new">
                  <Plus />
                  <ToolbarLabel>Nuevo lead</ToolbarLabel>
                </Link>
              </Button>
            )
          }
        />
      </div>

      <LeadResults search={search} view={view} canWrite={canWrite} onSearch={setSearch} />
    </div>
  )
}

function LeadFilters({
  search,
  onChange,
}: {
  search: LeadSearch
  onChange: (patch: Partial<LeadSearch>) => void
}) {
  const { members } = useAssignableTeam()
  return (
    <>
      <Select
        value={search.assigned ?? ALL}
        onValueChange={(v) => onChange({ assigned: v === ALL ? undefined : v })}
      >
        <SelectTrigger className="w-[11.5rem]" aria-label="Asesor asignado">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todos los asesores</SelectItem>
          <SelectItem value="me">Asignados a mí</SelectItem>
          <SelectItem value="unassigned">Sin asignar</SelectItem>
          {members.map((u) => (
            <SelectItem key={u.id} value={u.id}>
              {u.fullName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={search.source ?? ALL}
        onValueChange={(v) => onChange({ source: v === ALL ? undefined : (v as LeadSource) })}
      >
        <SelectTrigger className="w-[9.5rem]" aria-label="Origen">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todo origen</SelectItem>
          {(Object.keys(SOURCE_LABEL) as LeadSource[]).map((s) => (
            <SelectItem key={s} value={s}>
              {SOURCE_LABEL[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={search.channel ?? ALL}
        onValueChange={(v) => onChange({ channel: v === ALL ? undefined : (v as LeadChannel) })}
      >
        <SelectTrigger className="w-[10rem]" aria-label="Canal">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todo canal</SelectItem>
          {LEAD_CHANNELS.map((c) => (
            <SelectItem key={c} value={c}>
              <span className="inline-flex items-center gap-2">
                <ChannelGlyph channel={c} className="size-3.5" />
                {CHANNEL_LABEL[c]}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  )
}

function LeadResults({
  search,
  view,
  canWrite,
  onSearch,
}: {
  search: LeadSearch
  view: 'grid' | 'table'
  canWrite: boolean
  onSearch: (patch: Partial<LeadSearch>, resetPage?: boolean) => void
}) {
  const query = useQuery(leadListQuery(search))
  const data = query.data
  const qc = useQueryClient()
  // La página siguiente ya está en caché al pulsar "Siguiente".
  usePrefetchNextPage(
    data?.page,
    data?.totalPages,
    (page) => qc.prefetchQuery(leadListQuery({ ...search, page })),
    JSON.stringify({ ...search, page: undefined, view: undefined }),
  )
  const sort = search.sort ?? 'lastContactAt'
  const order = search.order ?? (sort === 'name' ? 'asc' : 'desc')
  const onSort = (next: LeadSort) => {
    const fallback = next === 'name' ? 'asc' : 'desc'
    const nextOrder = next === sort ? (order === 'asc' ? 'desc' : 'asc') : fallback
    onSearch({
      sort: next === 'lastContactAt' ? undefined : next,
      order: nextOrder === fallback ? undefined : nextOrder,
    })
  }
  const filtered = !!(
    search.q ||
    search.assigned ||
    search.source ||
    search.status ||
    search.verification ||
    search.review
  )

  if (query.isError && !data) {
    return (
      <Card className="py-0">
        <EmptyState
          icon={RefreshCw}
          title="No se pudieron cargar los leads"
          description="Revisa tu conexión e inténtalo de nuevo."
          actions={
            <Button variant="outline" onClick={() => void query.refetch()}>
              <RefreshCw />
              Reintentar
            </Button>
          }
        />
      </Card>
    )
  }

  return (
    <>
      <AnimatePresence mode="wait" initial={false}>
        <m.section
          key={view}
          variants={fade}
          initial="hidden"
          animate="visible"
          exit="exit"
          aria-label="Resultados"
          aria-busy={query.isFetching}
          className={cn(
            'transition-opacity duration-200',
            query.isPlaceholderData && 'pointer-events-none opacity-60',
          )}
        >
          {!data ? (
            view === 'grid' ? (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
                  <LeadCardSkeleton key={i} />
                ))}
              </div>
            ) : (
              <Card className="gap-0 overflow-hidden py-0">
                <LeadTableSkeleton />
              </Card>
            )
          ) : data.items.length === 0 ? (
            <Card className="py-0">
              {filtered ? (
                <EmptyState
                  icon={SearchX}
                  title="Ningún lead coincide con los filtros"
                  description={
                    search.status
                      ? `No hay leads en estado "${STATUS_LABEL[search.status]}" con esta búsqueda o filtros.`
                      : 'Prueba con otra búsqueda o quita algunos filtros.'
                  }
                  actions={
                    <Button
                      variant="outline"
                      onClick={() =>
                        onSearch({
                          q: undefined,
                          status: undefined,
                          source: undefined,
                          assigned: undefined,
                          verification: undefined,
                          review: undefined,
                        })
                      }
                    >
                      Ver todos los leads
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={Users}
                  title="Aún no tienes leads"
                  description="Cuando el Empleado IA atienda clientes por WhatsApp aparecerán aquí automáticamente. También puedes registrarlos a mano."
                  actions={
                    canWrite && (
                      <Button asChild>
                        <Link to="/leads/new">
                          <Plus />
                          Crear lead
                        </Link>
                      </Button>
                    )
                  }
                />
              )}
            </Card>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <AnimatePresence mode="popLayout" initial={false}>
                {data.items.map((lead, i) => (
                  <LeadCard key={lead.id} lead={lead} canWrite={canWrite} index={i} />
                ))}
              </AnimatePresence>
            </div>
          ) : (
            <Card className="gap-0 overflow-hidden py-0">
              <LeadTable
                items={data.items}
                sort={sort}
                order={order}
                onSort={onSort}
                canWrite={canWrite}
              />
            </Card>
          )}
        </m.section>
      </AnimatePresence>
      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="leads"
          onPageChange={(p) => onSearch({ page: p > 1 ? p : undefined }, false)}
        />
      )}
    </>
  )
}
