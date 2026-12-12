import type { PlatformTenantSummary, TenantStatus } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Building2, Eye, EyeOff, MapPin, PauseCircle, SearchX } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { StatusFilter } from '@/components/shared/status-filter'
import { ActionContextMenu } from '@/components/ui/action-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { cn, initials } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { platformOverviewQuery, tenantListQuery } from '../api'
import { TENANT_STATUS_LABELS } from '../labels'
import type { TenantSearch } from '../search'
import { useTenantActions } from '../use-platform-row-actions'
import { TenantSheet } from './tenant-sheet'

type Filter = TenantStatus | 'all'

const fmt = new Intl.NumberFormat('es-CO')

/** Inmobiliarias de la plataforma: estado, publicación en el portal y conteos. */
export function TenantsPage() {
  const search = useSearch({ from: '/_app/plataforma/inmobiliarias' })
  const navigate = useNavigate({ from: '/plataforma/inmobiliarias' })
  const overview = useQuery(platformOverviewQuery).data
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery(
    tenantListQuery(search),
  )
  const setSearch = (patch: Partial<TenantSearch>, resetPage = true) =>
    void navigate({
      search: (prev) => ({ ...prev, ...(resetPage ? { page: undefined } : {}), ...patch }),
      replace: true,
      resetScroll: false,
    })

  const t = overview?.tenants
  const options = [
    { value: 'all' as Filter, label: 'Todas', count: t?.total },
    { value: 'active' as Filter, label: 'Activas', count: t?.active, dot: 'bg-success' },
    {
      value: 'suspended' as Filter,
      label: 'Suspendidas',
      count: t?.suspended,
      dot: 'bg-destructive',
      alert: (t?.suspended ?? 0) > 0,
    },
  ]
  const filtered = !!(search.q || search.status)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        eyebrow="Consola de plataforma"
        title="Inmobiliarias"
        description={
          t
            ? `${fmt.format(t.total)} en total · ${fmt.format(t.inPortal)} ${t.inPortal === 1 ? 'visible' : 'visibles'} en el portal. Suspender deja su panel con un aviso y saca sus inmuebles del portal.`
            : 'Suspender deja su panel con un aviso y saca sus inmuebles del portal.'
        }
      />

      <DataToolbar
        search={search.q ?? ''}
        onSearchChange={(q) => setSearch({ q: q || undefined })}
        searchPlaceholder="Buscar por nombre, identificador o ciudad…"
        footer={
          <StatusFilter
            label="Filtrar por estado"
            value={search.status ?? 'all'}
            options={options}
            onChange={(v) => setSearch({ status: v === 'all' ? undefined : v })}
          />
        }
      />

      {isError ? (
        <Card className="py-0">
          <EmptyState
            icon={SearchX}
            title="No se pudieron cargar las inmobiliarias"
            description={error.message}
            actions={
              <Button variant="outline" onClick={() => void refetch()}>
                Reintentar
              </Button>
            }
          />
        </Card>
      ) : isPending ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
            <Card key={i} className="gap-4 p-5">
              <div className="flex items-center gap-3">
                <Skeleton className="size-11 rounded-xl" />
                <div className="grid flex-1 gap-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
              <Skeleton className="h-14 w-full" />
            </Card>
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <Card className="py-0">
          <EmptyState
            icon={filtered ? SearchX : Building2}
            title={filtered ? 'Sin coincidencias' : 'Aún no hay inmobiliarias'}
            description={
              filtered
                ? 'Ninguna inmobiliaria coincide con la búsqueda o el estado elegido.'
                : 'Se crean al aprobar una solicitud.'
            }
            actions={
              filtered && (
                <Button
                  variant="outline"
                  onClick={() => setSearch({ q: undefined, status: undefined })}
                >
                  Limpiar filtros
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <ul
          aria-label="Inmobiliarias"
          aria-busy={isPlaceholderData || undefined}
          className={cn(
            'grid grid-cols-[minmax(0,1fr)] gap-4 transition-opacity duration-200 sm:grid-cols-2 xl:grid-cols-3',
            isPlaceholderData && 'opacity-60',
          )}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {data.items.map((tenant) => (
              <TenantCard
                key={tenant.id}
                tenant={tenant}
                onOpen={() => setSearch({ id: tenant.id }, false)}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}

      {data && data.items.length > 0 && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          totalPages={data.totalPages}
          noun="inmobiliarias"
          onPageChange={(page) => setSearch({ page: page > 1 ? page : undefined }, false)}
        />
      )}

      <TenantSheet id={search.id} onClose={() => setSearch({ id: undefined }, false)} />
    </div>
  )
}

function TenantCard({ tenant: t, onOpen }: { tenant: PlatformTenantSummary; onOpen: () => void }) {
  const suspended = t.status === 'suspended'
  const { entries, dialog } = useTenantActions(t, onOpen)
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
            'group grid h-full w-full gap-4 rounded-2xl border bg-card p-5 text-left shadow-sm outline-none',
            'transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo)',
            'hover:-translate-y-0.5 hover:border-ring/30 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/30 motion-reduce:hover:translate-y-0',
            suspended && 'border-destructive/30 bg-destructive/[0.03]',
          )}
        >
          <div className="flex min-w-0 items-center gap-3 pr-8">
            <Avatar className="size-11 rounded-xl">
              {t.logoUrl && <AvatarImage src={t.logoUrl} alt="" className="object-contain" />}
              <AvatarFallback className="rounded-xl font-semibold">
                {initials(t.name)}
              </AvatarFallback>
            </Avatar>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate font-semibold">{t.name}</span>
              <span className="flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
                <span className="truncate">/{t.slug}</span>
                {t.city && (
                  <>
                    <span aria-hidden="true">·</span>
                    <MapPin className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t.city}</span>
                  </>
                )}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant={suspended ? 'destructive' : 'success'}>
              {suspended && <PauseCircle aria-hidden="true" />}
              {TENANT_STATUS_LABELS[t.status]}
            </Badge>
            <Badge variant={t.visibleInPortal ? 'soft' : 'secondary'}>
              {t.visibleInPortal ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
              {t.visibleInPortal ? 'En el portal' : 'Fuera del portal'}
            </Badge>
          </div>
          <dl className="grid grid-cols-3 gap-2 rounded-xl bg-muted/40 p-3 text-center">
            <div className="grid min-w-0 gap-0.5">
              <dt className="order-2 truncate text-muted-foreground text-xs">Inmuebles</dt>
              <dd className="font-bold font-display text-lg tabular-nums leading-tight">
                {fmt.format(t.counts.activeProperties)}
                <span className="font-medium text-muted-foreground text-xs">
                  /{fmt.format(t.counts.properties)}
                </span>
              </dd>
            </div>
            <div className="grid min-w-0 gap-0.5">
              <dt className="order-2 truncate text-muted-foreground text-xs">Leads</dt>
              <dd className="font-bold font-display text-lg tabular-nums leading-tight">
                {fmt.format(t.counts.leads)}
              </dd>
            </div>
            <div className="grid min-w-0 gap-0.5">
              <dt className="order-2 truncate text-muted-foreground text-xs">Usuarios</dt>
              <dd className="font-bold font-display text-lg tabular-nums leading-tight">
                {fmt.format(t.counts.users)}
              </dd>
            </div>
          </dl>
        </button>
        <RowActionsMenu
          entries={entries}
          label={`Acciones de ${t.name}`}
          className="absolute top-4 right-4"
        />
        {dialog}
      </m.li>
    </ActionContextMenu>
  )
}
