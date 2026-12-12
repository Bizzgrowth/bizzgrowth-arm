import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import type { CatalogSearch } from '@/features/public-catalog/search'
import type { Facets, Patch } from './filters'
import { FiltersPanel } from './filters-panel'

/** "Ver 24 inmuebles" (o "Ver inmuebles" mientras llega el conteo). */
export const seeResultsLabel = (total: number | undefined) =>
  total === undefined ? 'Ver inmuebles' : `Ver ${total} ${total === 1 ? 'inmueble' : 'inmuebles'}`

/**
 * Panel inferior (sheet) con TODOS los filtros: solo en el celular y la tableta (en escritorio
 * están en la columna fija del listado, nunca en un panel que se abre). El conteo del botón final
 * se actualiza con cada cambio.
 */
export function FiltersSheet({
  open,
  onOpenChange,
  search,
  facets,
  total,
  onChange,
  onReset,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  search: CatalogSearch
  facets: Facets | undefined
  total: number | undefined
  onChange: (p: Patch) => void
  onReset: () => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="h-[88dvh] max-h-[88dvh] gap-0"
        aria-describedby={undefined}
      >
        {/* Asa del panel inferior (solo visual). */}
        <span
          aria-hidden="true"
          className="mx-auto mt-2.5 block h-1.5 w-10 rounded-full bg-muted-foreground/30"
        />
        <SheetHeader className="border-b pt-3">
          <SheetTitle className="font-serif text-2xl">Filtros</SheetTitle>
          <SheetDescription>Los resultados se actualizan al elegir.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto overscroll-contain p-5">
          <FiltersPanel search={search} facets={facets} onChange={onChange} />
        </div>
        <SheetFooter className="flex-row border-t pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <Button variant="ghost" className="flex-1" onClick={onReset}>
            Limpiar
          </Button>
          <Button className="flex-[2]" onClick={() => onOpenChange(false)}>
            {seeResultsLabel(total)}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
