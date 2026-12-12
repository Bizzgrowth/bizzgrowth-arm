import type { PropertyListItem } from '@inmobiliaria/contracts'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import type { PropertySearch, PropertySort } from '../search'
import { PropertyTableRow } from './property-table-row'

function SortHeader({
  field,
  label,
  search,
  onSort,
  className,
}: {
  field: PropertySort
  label: string
  search: PropertySearch
  onSort: (sort: PropertySort, order: 'asc' | 'desc') => void
  className?: string
}) {
  const current = (search.sort ?? 'createdAt') === field
  const order = search.order ?? (search.sort === 'title' ? 'asc' : 'desc')
  const Icon = !current ? ArrowUpDown : order === 'asc' ? ArrowUp : ArrowDown
  return (
    <TableHead
      className={className}
      aria-sort={current ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() =>
          onSort(
            field,
            current && order === 'desc'
              ? 'asc'
              : current
                ? 'desc'
                : field === 'title'
                  ? 'asc'
                  : 'desc',
          )
        }
        className="inline-flex items-center gap-1 uppercase tracking-wide outline-none hover:text-foreground focus-visible:text-foreground"
      >
        {label}
        <Icon className={cn('size-3.5', !current && 'opacity-40')} aria-hidden="true" />
      </button>
    </TableHead>
  )
}

/** Vista de tabla del listado (orden por columnas, filas animadas). */
export function PropertyTable({
  items,
  search,
  onSort,
}: {
  items: PropertyListItem[]
  search: PropertySearch
  onSort: (sort: PropertySort, order: 'asc' | 'desc') => void
}) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            <SortHeader
              field="title"
              label="Propiedad"
              search={search}
              onSort={onSort}
              className="min-w-72"
            />
            <TableHead>Operación</TableHead>
            <SortHeader field="price" label="Precio" search={search} onSort={onSort} />
            <TableHead>Ubicación</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead className="text-center">Ficha</TableHead>
            <SortHeader field="viewCount" label="Visitas" search={search} onSort={onSort} />
            <SortHeader field="updatedAt" label="Actualizada" search={search} onSort={onSort} />
            <TableHead className="w-10">
              <span className="sr-only">Acciones</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <AnimatePresence initial={false} mode="popLayout">
            {items.map((p) => (
              <PropertyTableRow key={p.id} property={p} />
            ))}
          </AnimatePresence>
        </TableBody>
      </Table>
    </div>
  )
}

export function PropertyTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm" aria-hidden="true">
      <div className="h-10 border-b bg-muted/30" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className="flex items-center gap-4 border-b px-3 py-3 last:border-0">
          <Skeleton className="size-12 rounded-lg" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-4 w-24 md:block" />
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
        </div>
      ))}
    </div>
  )
}
