import { ArrowUpDown, LayoutGrid, List, Map as MapIcon, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import type { CatalogSearch, CatalogSort, CatalogView } from '@/features/public-catalog/search'
import { cn } from '@/lib/utils'
import { Segment } from './fields'
import { ALL, countFilters, type Facets, type Patch, SORT_LABELS, SORT_OPTIONS } from './filters'
import { FiltersSheet } from './filters-sheet'
import { ResultsSearchField } from './search-field'

export { ActiveChips } from './active-chips'
export { Segment } from './fields'
export { countFilters, OPERATION_OPTIONS, SORT_LABELS } from './filters'
export { FiltersSidebar } from './filters-sidebar'

const VIEWS: { value: CatalogView | undefined; label: string; icon: typeof List }[] = [
  { value: undefined, label: 'Cuadrícula', icon: LayoutGrid },
  { value: 'list', label: 'Lista', icon: List },
  { value: 'map', label: 'Mapa', icon: MapIcon },
]

/** "Mostrando 1–24 de 57 inmuebles" (o "Mostrando 5 inmuebles" si caben en una página). */
export function rangeLabel(page: number, pageSize: number, total: number) {
  if (total === 0) return 'Sin resultados'
  const noun = total === 1 ? 'inmueble' : 'inmuebles'
  if (total <= pageSize) return `Mostrando ${total} ${noun}`
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  return `Mostrando ${from}–${to} de ${total} ${noun}`
}

/** Orden: en escritorio con su texto; en el celular solo el icono (mismo control accesible). */
function SortSelect({
  value,
  onChange,
}: {
  value: CatalogSort | undefined
  onChange: (p: Patch) => void
}) {
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(v) => onChange({ sort: v === ALL ? undefined : (v as CatalogSort) })}
    >
      <SelectTrigger
        aria-label={`Ordenar por: ${SORT_LABELS[value ?? 'featured']}`}
        className="w-10 shrink-0 justify-center px-0 max-lg:[&>svg:last-child]:hidden lg:w-64 lg:justify-between lg:px-3"
      >
        <ArrowUpDown className="size-4 shrink-0 lg:hidden" aria-hidden="true" />
        <span className="max-lg:sr-only">
          <span className="text-muted-foreground">Ordenar: </span>
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent align="end" className="min-w-56">
        <SelectItem value={ALL}>{SORT_LABELS.featured}</SelectItem>
        {SORT_OPTIONS.map((s) => (
          <SelectItem key={s} value={s}>
            {SORT_LABELS[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * Barra FIJA del listado. Escritorio: buscar · conteo ··· orden · vista (Cuadrícula, Lista,
 * Mapa); los filtros están en la columna fija de la izquierda (en las tres vistas). Celular: buscar · «Filtros (N)» · orden, todo a 40 px en una fila; el mapa se
 * abre con el botón flotante. Debe ser hija directa de la sección (si no, deja de estar fija).
 */
export function PortalToolbar({
  search,
  facets,
  total,
  page,
  pageSize,
  onChange,
  onReset,
  onViewIntent,
  className,
}: {
  search: CatalogSearch
  facets: Facets | undefined
  total: number | undefined
  page: number
  pageSize: number
  onChange: (p: Patch) => void
  onReset: () => void
  /** Al acercarse a «Mapa» (precarga del mapa). */
  onViewIntent?: () => void
  /** `top-…` según lo que haya fijo encima (cabecera del catálogo). */
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const count = countFilters(search)
  const view = search.view ?? 'cards'

  return (
    <>
      {/* Ancho completo: la barra abarca las 3 columnas de la sección (márgenes incluidos) y sus
          controles se alinean con la columna central del contenido (subgrid). */}
      <div
        className={cn(
          'sticky z-20 col-span-full! grid grid-cols-subgrid border-b bg-background/88 py-3 backdrop-blur-xl supports-[backdrop-filter]:bg-background/75',
          className,
        )}
      >
        <div className="col-start-2 flex min-w-0 items-center gap-2 lg:gap-3">
          <ResultsSearchField
            value={search.q}
            onCommit={(q) => onChange({ q })}
            className="flex-1 lg:max-w-xs xl:max-w-sm"
          />
          <div
            className="hidden whitespace-nowrap text-muted-foreground text-sm tabular-nums lg:block"
            aria-live="polite"
          >
            {total === undefined ? (
              <Skeleton className="h-4 w-32" />
            ) : (
              rangeLabel(page, pageSize, total)
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2 lg:ml-auto">
            <Button
              variant="outline"
              onClick={() => setOpen(true)}
              aria-label={count > 0 ? `Filtros (${count} activos)` : 'Filtros'}
              className="bg-card shadow-xs lg:hidden"
            >
              <SlidersHorizontal />
              <span>Filtros</span>
              {count > 0 && (
                <span className="flex size-5 items-center justify-center rounded-full bg-foreground text-[0.7rem] text-background tabular-nums">
                  {count}
                </span>
              )}
            </Button>
            <SortSelect value={search.sort} onChange={onChange} />
            <Segment<CatalogView>
              label="Vista de resultados"
              value={view === 'cards' ? undefined : view}
              options={VIEWS}
              onChange={(v) => onChange({ view: v })}
              onIntent={onViewIntent}
              labelsFrom="xl"
              className="max-lg:hidden [&>button]:flex-none"
            />
          </div>
        </div>
      </div>
      <FiltersSheet
        open={open}
        onOpenChange={setOpen}
        search={search}
        facets={facets}
        total={total}
        onChange={onChange}
        onReset={onReset}
      />
    </>
  )
}
