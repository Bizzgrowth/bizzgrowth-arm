import { useQuery } from '@tanstack/react-query'
import { SearchX } from 'lucide-react'
import { useCallback, useDeferredValue, useRef, useState } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton } from '@/components/ui/skeleton'
import { prefersReducedMotion } from '@/features/maps/geo-utils'
import { PUBLIC_RETRY_HINT } from '@/features/public/public-copy'
import {
  type CatalogSearch,
  catalogQueryString,
  hasSearchFilters,
} from '@/features/public-catalog/search'
import { useWide } from '@/features/public-catalog/use-wide'
import { PROPERTY_TYPE_PLURALS } from '@/lib/property-types'
import { cn } from '@/lib/utils'
import { PORTAL_PAGE_SIZE, portalPropertiesQuery } from './api'
import { PortalCard } from './portal-card'
import { PortalPagination } from './portal-pagination'
import { PortalCardSkeleton, PortalRowSkeleton } from './portal-skeletons'
import { ActiveChips, FiltersSidebar, PortalToolbar } from './portal-toolbar'
import { ResultsFloating } from './results-floating'
import { RESULTS_LAYOUT, STICKY, type StickyOffset } from './results-layout'
import { prefetchResultsMap, ResultsMap } from './results-map'
import { useListingScrollMemory } from './use-listing-scroll'
import { usePageLinks } from './use-page-links'

/** "24 apartamentos en venta en Medellín" según los filtros. */
export function resultsHeading(total: number, search: CatalogSearch) {
  const { one, many } = search.propertyType
    ? PROPERTY_TYPE_PLURALS[search.propertyType]
    : { one: 'inmueble', many: 'inmuebles' }
  const op =
    search.operationType === 'rent'
      ? ' en arriendo'
      : search.operationType === 'sale'
        ? ' en venta'
        : ''
  const where = search.zone ?? search.city
  return `${total} ${total === 1 ? one : many}${op}${where ? ` en ${where}` : ''}`
}

/** Título de la sección con todos los inmuebles del portal (sin filtros). */
export const PORTAL_RESULTS_TITLE = 'Todos los inmuebles'

// En su módulo: `/guardados` usa la misma rejilla sin cargar el listado.
export { PORTAL_GRID } from './portal-grid'

/** Enlace de una página con los mismos filtros (`?page=N`; la 1 sin la clave). */
function pageHref(search: CatalogSearch, page: number) {
  const path = typeof window === 'undefined' ? '/' : window.location.pathname
  return `${path}${catalogQueryString({ ...search, page: page > 1 ? page : undefined })}`
}

/**
 * Todos los inmuebles con filtros en la URL («ordenar el portal»). Lo usan `/` (todas las
 * inmobiliarias) y `/p/:slug` (`tenant` fijo).
 *  - Escritorio: columna de filtros FIJA a la izquierda (con su propio scroll), barra fija con
 *    buscar · conteo · orden · vista; Cuadrícula, Lista o Mapa al lado (lista + mapa fijo, el
 *    marcador y la tarjeta se resaltan juntos).
 *  - Celular: barra fija con buscar · «Filtros (N)» (panel inferior) · orden; «Mapa / Lista»
 *    flotante.
 *  - Paginación numerada (`?page=N`): el listado no crece sin fin; «Volver arriba» y, al volver
 *    de una ficha, la misma tarjeta en el mismo sitio.
 */
export function PortalResults({
  search,
  onSearchChange,
  tenant,
  headingId = 'resultados',
  title,
  stickyOffset = 'none',
}: {
  search: CatalogSearch
  onSearchChange: (patch: Partial<CatalogSearch> | null) => void
  tenant?: string
  headingId?: string
  /** Título de la sección cuando no hay filtros (p. ej. "Todos los inmuebles"). */
  title?: string
  /** `header`: hay una cabecera fija de 64 px encima (catálogo de una inmobiliaria). */
  stickyOffset?: StickyOffset
}) {
  const view = search.view ?? 'cards'
  const map = view === 'map'
  const list = view === 'list'
  const wide = useWide()
  const query = useQuery(portalPropertiesQuery(search, tenant))
  // Las tarjetas se pintan con prioridad de transición: la llegada de los datos no bloquea el
  // hilo principal en móviles (TBT). El primer render (también al HIDRATAR la isla) usa
  // `null` aunque los datos ya estén en caché: así coincide con el HTML del build (esqueletos).
  const data = useDeferredValue(query.data ?? null, null)
  const waiting = data === null && !(query.isError && query.data === undefined)
  const items = data?.items ?? []
  const total = data?.total
  const page = data?.page ?? search.page ?? 1
  const filtered = hasSearchFilters(search)
  const sticky = STICKY[stickyOffset]

  const section = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const onHover = useCallback((id: string | null) => setActiveId(id), [])
  useListingScrollMemory(section, !waiting && items.length > 0)
  usePageLinks(page, data?.totalPages, filtered)

  /** Al inicio del listado (cambio de página, «Volver arriba»), con el foco en su título. */
  const toTop = useCallback(() => {
    section.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
    heading.current?.focus({ preventScroll: true })
  }, [])
  const goToPage = (n: number) => {
    onSearchChange({ page: n })
    toTop()
  }

  const chips = (
    <ActiveChips search={search} onChange={onSearchChange} onReset={() => onSearchChange(null)} />
  )
  const pagination = data && (
    <PortalPagination
      page={page}
      totalPages={data.totalPages}
      href={(n) => pageHref(search, n)}
      onPage={goToPage}
    />
  )
  const layout = list ? 'row' : 'card'
  const grid = map ? RESULTS_LAYOUT.mapGrid : list ? RESULTS_LAYOUT.list : RESULTS_LAYOUT.grid

  const results = waiting ? (
    <ul className={grid} aria-busy="true" aria-label="Cargando inmuebles">
      {Array.from({ length: list ? 4 : 6 }, (_, i) =>
        list ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: marcadores estáticos
          <PortalRowSkeleton key={i} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: marcadores estáticos
          <PortalCardSkeleton key={i} />
        ),
      )}
    </ul>
  ) : query.isError && !data ? (
    <QueryErrorState
      error={query.error}
      title="No pudimos cargar los inmuebles"
      description={PUBLIC_RETRY_HINT}
      onRetry={() => void query.refetch()}
    />
  ) : items.length === 0 ? (
    <EmptyState
      icon={SearchX}
      title={
        search.propertyType
          ? `No encontramos ${PROPERTY_TYPE_PLURALS[search.propertyType].many} con esos filtros`
          : 'No encontramos inmuebles con esos filtros'
      }
      description="Quita algún filtro, amplía el rango de precio o prueba con otro barrio."
      actions={
        <Button variant="outline" onClick={() => onSearchChange(null)}>
          Quitar los filtros
        </Button>
      }
    />
  ) : (
    <ul
      className={cn(
        grid,
        'transition-opacity duration-300',
        query.isPlaceholderData && 'pointer-events-none opacity-55',
        map && 'max-lg:hidden',
      )}
      aria-busy={query.isPlaceholderData || undefined}
    >
      {items.map((p, i) => (
        <PortalCard
          key={p.id}
          property={p}
          layout={layout}
          priority={i === 0}
          className="reveal-rise"
          active={map && activeId === p.id}
          onHover={map ? onHover : undefined}
        />
      ))}
    </ul>
  )

  return (
    <section
      ref={section}
      id="propiedades"
      aria-labelledby={headingId}
      // Rejilla a ancho completo: márgenes laterales (--g) + columna central de hasta 100rem. El
      // contenido va en la central (`*:col-start-2`); la barra fija ocupa las tres (de borde a borde).
      className={cn(
        'grid w-full grid-cols-[minmax(var(--g),1fr)_minmax(0,calc(100rem-2*var(--g)))_minmax(var(--g),1fr)] gap-x-0 gap-y-5 pt-12 pb-20 [--g:1rem] *:col-start-2 sm:[--g:1.5rem] lg:[--g:2.5rem] lg:pt-16',
        sticky.scrollMargin,
      )}
    >
      <div className="grid min-w-0 gap-1">
        <h2
          ref={heading}
          id={headingId}
          tabIndex={-1}
          // Alto reservado: el conteo real no empuja la barra (CLS 0).
          className="min-h-10 font-medium font-serif text-3xl leading-tight tracking-tight outline-none sm:text-4xl"
        >
          {!filtered && title ? (
            // El HTML pre-renderizado (sin filtros) trae este título; si la página se abrió
            // con filtros (`data-portal-filtered`, theme-init.js) se ve el esqueleto del conteo
            // hasta hidratar, sin el título genérico ni la línea vacía de debajo.
            <>
              <span data-portal-all="">{title}</span>
              <Skeleton data-portal-filtered-only="" className="hidden h-9 w-72 max-w-full" />
            </>
          ) : waiting || total === undefined ? (
            <Skeleton className="h-9 w-72 max-w-full" />
          ) : (
            resultsHeading(total, search)
          )}
        </h2>
        {!filtered && title && (
          <p data-portal-all="" className="min-h-6 text-muted-foreground">
            {total === undefined
              ? ' '
              : `${total} ${total === 1 ? 'inmueble disponible' : 'inmuebles disponibles'}`}
          </p>
        )}
      </div>

      <PortalToolbar
        search={search}
        facets={data?.facets}
        total={total}
        page={page}
        pageSize={PORTAL_PAGE_SIZE}
        onChange={onSearchChange}
        onReset={() => onSearchChange(null)}
        onViewIntent={prefetchResultsMap}
        className={sticky.bar}
      />

      <div className={RESULTS_LAYOUT.body}>
        {/* Columna de filtros DENTRO del listado (escritorio, también en la vista Mapa): se queda
            fija mientras se bajan los inmuebles y se suelta al terminar la sección (no tapa el
            pie). En el celular no se pinta (TBT): allí están en el panel del botón «Filtros»; el
            CSS la oculta antes de hidratar. */}
        {wide && (
          <FiltersSidebar
            search={search}
            facets={data?.facets}
            onChange={onSearchChange}
            onReset={() => onSearchChange(null)}
            className={cn('hidden lg:flex', sticky.aside)}
          />
        )}
        <div className="grid min-w-0 content-start gap-5">
          {chips}
          {map ? (
            <div className={RESULTS_LAYOUT.split}>
              {/* Celular: el mapa ocupa la vista; tableta/escritorio angosto: encima de la lista;
                  desde 1280: a la derecha y fijo. Un solo mapa para todos los anchos. */}
              <div className="min-w-0 xl:order-2">
                <ResultsMap
                  items={items}
                  activeId={activeId}
                  onActive={onHover}
                  fullscreen={!wide}
                  className={cn('h-[calc(100dvh-11rem)] min-h-96 lg:h-[26rem]', sticky.map)}
                />
              </div>
              <div className="grid min-w-0 content-start gap-5">
                {results}
                {pagination}
              </div>
            </div>
          ) : (
            <>
              {results}
              {pagination}
            </>
          )}
        </div>
      </div>

      <ResultsFloating
        section={section}
        map={map}
        onToggleMap={() => {
          onSearchChange({ view: map ? undefined : 'map' })
          toTop()
        }}
        onTop={toTop}
      />
    </section>
  )
}
