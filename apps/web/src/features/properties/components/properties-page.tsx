import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { House, Plus, RefreshCw, SearchX } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { PaginationBar } from '@/components/shared/pagination-bar'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'
import { Button } from '@/components/ui/button'
import { ToolbarLabel } from '@/components/ui/data-toolbar'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { usePermissions } from '@/features/auth/use-permissions'
import { ImportButton } from '@/features/imports/components/import-button'
import { cn } from '@/lib/utils'
import { fade } from '@/motion/presets'
import { propertyListQuery } from '../queries'
import { activeFilterCount, PROPERTY_PAGE_SIZE, type PropertySearch } from '../search'
import { useNewViewsToast } from '../use-new-views-toast'
import { PropertyCard, PropertyCardSkeleton } from './property-card'
import { type FilterPatch, PropertyFilters } from './property-filters'
import { PropertyTable, PropertyTableSkeleton } from './property-table'

const route = getRouteApi('/_app/properties/')

export function PropertiesPage() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const { can } = usePermissions()
  const query = useQuery(propertyListQuery(search))
  const data = query.data
  const qc = useQueryClient()
  // La página siguiente ya está en caché al pulsar "Siguiente".
  usePrefetchNextPage(
    data?.page,
    data?.totalPages,
    (page) => qc.prefetchQuery(propertyListQuery({ ...search, page })),
    JSON.stringify({ ...search, page: undefined, view: undefined }),
  )
  const view = search.view ?? 'grid'
  useNewViewsToast(data?.items)

  // Cambiar filtros vuelve a la página 1; cambiar solo la vista conserva la página.
  const update = (patch: FilterPatch) => {
    const onlyView = Object.keys(patch).every((k) => k === 'view')
    void navigate({
      search: (prev: PropertySearch) => ({
        ...prev,
        ...patch,
        page: onlyView ? prev.page : undefined,
      }),
      replace: true,
      resetScroll: false,
    })
  }

  const filtered = activeFilterCount(search) > 0 || !!search.q

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Propiedades"
        description={
          data
            ? `${data.total} ${data.total === 1 ? 'inmueble' : 'inmuebles'} en tu inventario${filtered ? ' con estos filtros' : ''}.`
            : 'Inventario de inmuebles en venta y arriendo.'
        }
        actions={<ImportButton entity="properties" />}
      />
      <PropertyFilters
        search={search}
        onChange={update}
        primary={
          can('properties:write') && (
            <Button asChild>
              <Link to="/properties/new">
                <Plus />
                <ToolbarLabel>Nueva propiedad</ToolbarLabel>
              </Link>
            </Button>
          )
        }
      />

      {query.isError && !data ? (
        <EmptyState
          icon={RefreshCw}
          title="No pudimos cargar las propiedades"
          description={query.error instanceof Error ? query.error.message : undefined}
          actions={
            <Button variant="outline" onClick={() => void query.refetch()}>
              <RefreshCw />
              Reintentar
            </Button>
          }
        />
      ) : (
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
              // Columnas según el ancho REAL del listado (con o sin menú lateral): a 1024 con el
              // menú abierto 3 columnas partían el precio ("$" sola en una línea).
              '@container transition-opacity duration-200',
              query.isPlaceholderData && 'pointer-events-none opacity-60',
            )}
          >
            {!data ? (
              view === 'grid' ? (
                <div className="grid gap-5 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
                  {Array.from({ length: 6 }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
                    <PropertyCardSkeleton key={i} />
                  ))}
                </div>
              ) : (
                <PropertyTableSkeleton />
              )
            ) : data.items.length === 0 ? (
              filtered ? (
                <EmptyState
                  icon={SearchX}
                  title="Sin resultados"
                  description="Ninguna propiedad coincide con la búsqueda o los filtros."
                  actions={
                    <Button
                      variant="outline"
                      onClick={() =>
                        void navigate({ search: { view: search.view }, replace: true })
                      }
                    >
                      Limpiar filtros
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={House}
                  title="Aún no tienes propiedades"
                  description="Registra tu primer inmueble: puedes pegar la descripción y dejar que la IA llene la ficha."
                  actions={
                    can('properties:write') && (
                      <Button asChild>
                        <Link to="/properties/new">
                          <Plus />
                          Nueva propiedad
                        </Link>
                      </Button>
                    )
                  }
                />
              )
            ) : view === 'grid' ? (
              <div className="grid gap-5 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
                <AnimatePresence mode="popLayout" initial={false}>
                  {data.items.map((p, i) => (
                    <PropertyCard key={p.id} property={p} index={i} />
                  ))}
                </AnimatePresence>
              </div>
            ) : (
              <PropertyTable
                items={data.items}
                search={search}
                onSort={(sort, order) =>
                  update({
                    sort: sort === 'createdAt' ? undefined : sort,
                    order: order === (sort === 'title' ? 'asc' : 'desc') ? undefined : order,
                  })
                }
              />
            )}
          </m.section>
        </AnimatePresence>
      )}

      {data && (
        <PaginationBar
          page={data.page}
          pageSize={data.pageSize || PROPERTY_PAGE_SIZE}
          total={data.total}
          totalPages={data.totalPages}
          noun="propiedades"
          onPageChange={(page) => {
            void navigate({
              search: (prev: PropertySearch) => ({ ...prev, page: page > 1 ? page : undefined }),
              resetScroll: true,
            })
          }}
        />
      )}
    </div>
  )
}
