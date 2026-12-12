import type { ModerationFlag, ModerationPropertySummary } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  EyeOff,
  FolderOpen,
  ImageIcon,
  MapPin,
  SearchX,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { formatRelative } from '@/components/shared/formatters'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { StatusFilter } from '@/components/shared/status-filter'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { moderationPropertiesQuery } from '../../api'
import type { ModerationSearch } from '../../search'
import { mediaSrc, QueueError, SensitivePreview, type SetSearch, TenantChip } from './shared'

const money = (n: number, currency: string) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency, maximumFractionDigits: 0 }).format(
    n,
  )

export function PropertiesQueue({
  search,
  setSearch,
}: {
  search: ModerationSearch
  setSearch: SetSearch
}) {
  const view = search.view ?? 'open'
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    moderationPropertiesQuery(search),
  )
  return (
    <>
      <DataToolbar
        search={search.q ?? ''}
        onSearchChange={(q) => setSearch({ q: q || undefined })}
        searchPlaceholder="Buscar título, código o ciudad…"
        footer={
          <StatusFilter
            label="Filtrar alertas"
            value={view}
            options={[
              { value: 'open', label: 'Sin revisar', dot: 'bg-warning' },
              { value: 'reviewed', label: 'Revisadas', dot: 'bg-success' },
              { value: 'hidden', label: 'Ocultas', dot: 'bg-destructive' },
            ]}
            onChange={(v) => setSearch({ view: v === 'open' ? undefined : v })}
          />
        }
      />
      {isError ? (
        <QueueError message={error.message} retry={() => void refetch()} />
      ) : isPending ? (
        <Card className="gap-0 divide-y overflow-hidden py-0" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <div key={i} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
              <Skeleton className="h-14 w-20 rounded-lg" />
              <div className="grid flex-1 gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3.5 w-1/3" />
              </div>
            </div>
          ))}
        </Card>
      ) : data.items.length === 0 ? (
        <Card className="py-0">
          <EmptyState
            icon={view === 'open' ? ShieldCheck : SearchX}
            title={view === 'open' ? 'Sin alertas por revisar' : 'Sin resultados'}
            description={
              view === 'open'
                ? 'Cuando el filtro automático marque un dato raro en algo publicado (un precio absurdo, un texto dudoso), aparecerá aquí.'
                : 'No hay propiedades con esa vista o búsqueda.'
            }
          />
        </Card>
      ) : (
        <Card
          className={cn(
            'gap-0 overflow-hidden py-0 transition-opacity duration-200',
            isPlaceholderData && 'opacity-60',
          )}
          aria-busy={isPlaceholderData || undefined}
        >
          <ul className="divide-y" aria-label="Propiedades con alertas">
            <AnimatePresence initial={false}>
              {data.items.map((p) => (
                <PropertyRow key={p.id} p={p} onOpen={() => setSearch({ id: p.id }, false)} />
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
          noun="propiedades"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined }, false)}
        />
      )}
    </>
  )
}

function PropertyRow({ p, onOpen }: { p: ModerationPropertySummary; onOpen: () => void }) {
  const flags = p.moderation.flags.filter((f) => f.severity === 'warning')
  const sensitive = !!p.coverUrl?.startsWith('/platform/')
  const entries = tidyEntries([
    { type: 'item', id: 'open', icon: <FolderOpen />, label: 'Abrir revisión', onSelect: onOpen },
  ])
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
            'group grid w-full grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-4 py-3 pr-14 pl-4 text-left outline-none sm:pl-5',
            'md:grid-cols-[6rem_minmax(0,1.6fr)_minmax(0,1fr)_8.5rem]',
            'transition-colors duration-150 hover:bg-accent/50 focus-visible:bg-accent/60',
          )}
        >
          <SensitivePreview
            src={mediaSrc(p.coverUrl)}
            alt=""
            sensitive={sensitive}
            revealable={false}
            className="aspect-[4/3] w-full rounded-lg"
          />
          <span className="grid min-w-0 gap-1">
            <span className="truncate font-semibold">{p.title}</span>
            {flags[0] && (
              <span className="line-clamp-1 text-muted-foreground text-xs">{flags[0].message}</span>
            )}
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-sm">
              <TenantChip tenant={p.tenant} />
            </span>
            <span className="flex flex-wrap gap-1.5 md:hidden">
              <RowBadges p={p} flags={flags} />
            </span>
          </span>
          <span className="hidden min-w-0 gap-0.5 text-muted-foreground text-sm md:grid">
            <span className="truncate font-medium text-foreground tabular-nums">
              {money(p.operationType === 'rent' ? (p.rentPrice ?? p.price) : p.price, p.currency)}
            </span>
            <span className="flex min-w-0 items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{p.city}</span>
            </span>
          </span>
          <span className="hidden flex-wrap justify-end gap-1.5 md:flex">
            <RowBadges p={p} flags={flags} />
            <span className="w-full text-right text-muted-foreground text-xs">
              {formatRelative(p.updatedAt)}
            </span>
          </span>
        </button>
        <RowActionsMenu
          entries={entries}
          label={`Acciones de ${p.title}`}
          className="absolute top-1/2 right-3 -translate-y-1/2 sm:right-4"
        />
      </m.li>
    </ActionContextMenu>
  )
}

function RowBadges({ p, flags }: { p: ModerationPropertySummary; flags: ModerationFlag[] }) {
  return (
    <>
      {p.moderation.status === 'hidden' ? (
        <>
          <Badge variant="destructive">
            <EyeOff aria-hidden="true" />
            Oculta
          </Badge>
          {p.alertStatus === 'open' && <Badge variant="warning">Editada después</Badge>}
        </>
      ) : p.moderation.status === 'blocked' ? (
        <Badge variant="destructive" title="Tiene una foto o video para adultos">
          <EyeOff aria-hidden="true" />
          No publicada
        </Badge>
      ) : (
        <Badge variant="success">Publicada</Badge>
      )}
      {flags.length > 0 && (
        <Badge variant="warning">
          <TriangleAlert aria-hidden="true" />
          {flags.length} {flags.length === 1 ? 'alerta' : 'alertas'}
        </Badge>
      )}
      {p.alertStatus === 'reviewed' && <Badge variant="soft">Revisada</Badge>}
      {p.mediaAlerts > 0 && (
        <Badge variant="soft">
          <ImageIcon aria-hidden="true" />
          {p.mediaAlerts} {p.mediaAlerts === 1 ? 'foto con alerta' : 'fotos con alerta'}
        </Badge>
      )}
    </>
  )
}
