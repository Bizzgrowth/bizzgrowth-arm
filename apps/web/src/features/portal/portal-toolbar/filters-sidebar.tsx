import type { CatalogSearch } from '@/features/public-catalog/search'
import { cn } from '@/lib/utils'
import { countFilters, type Facets, type Patch } from './filters'
import { FiltersPanel } from './filters-panel'

/**
 * Columna de filtros FIJA a la izquierda (escritorio; patrón Fincaraíz/Metrocuadrado):
 * se queda a la vista mientras se recorre el listado y, si es más alta que la pantalla, tiene su
 * propio scroll (`overscroll-contain`: al llegar al final no arrastra la página).
 */
export function FiltersSidebar({
  search,
  facets,
  onChange,
  onReset,
  className,
}: {
  search: CatalogSearch
  facets: Facets | undefined
  onChange: (p: Patch) => void
  onReset: () => void
  /** Posición fija (`sticky top-…` y alto máximo) según lo que haya fijo encima. */
  className?: string
}) {
  const count = countFilters(search)
  return (
    <aside
      aria-labelledby="filtros-titulo"
      className={cn('flex-col overflow-hidden rounded-2xl border bg-card shadow-xs', className)}
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-5">
        <h2 id="filtros-titulo" className="flex items-center gap-2 font-serif text-xl">
          Filtros
          {count > 0 && (
            <span className="flex size-5 items-center justify-center rounded-full bg-foreground font-sans text-[0.7rem] text-background tabular-nums">
              {count}
              <span className="sr-only"> activos</span>
            </span>
          )}
        </h2>
        <button
          type="button"
          onClick={onReset}
          disabled={count === 0 && !search.q}
          className="h-8 rounded-md px-2 font-medium text-primary text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60"
        >
          Limpiar
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 [scrollbar-width:thin]">
        <FiltersPanel search={search} facets={facets} onChange={onChange} />
      </div>
    </aside>
  )
}
