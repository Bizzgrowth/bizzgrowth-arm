import type { LeadListItem } from '@inmobiliaria/contracts'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LeadSort } from '../search'
import { LeadTableRow } from './lead-table-row'

const COLUMNS: { key: LeadSort | null; label: string; className?: string }[] = [
  { key: 'name', label: 'Lead' },
  { key: null, label: 'Estado' },
  { key: null, label: 'Origen', className: 'hidden md:table-cell' },
  { key: 'score', label: 'Puntaje', className: 'hidden sm:table-cell' },
  { key: null, label: 'Asesor', className: 'hidden lg:table-cell' },
  { key: 'lastContactAt', label: 'Último contacto', className: 'hidden sm:table-cell' },
]

export function LeadTable({
  items,
  sort,
  order,
  onSort,
  canWrite,
}: {
  items: LeadListItem[]
  sort: LeadSort
  order: 'asc' | 'desc'
  onSort: (sort: LeadSort) => void
  canWrite: boolean
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {COLUMNS.map((c) => (
            <TableHead
              key={c.label}
              className={c.className}
              aria-sort={
                c.key && c.key === sort ? (order === 'asc' ? 'ascending' : 'descending') : undefined
              }
            >
              {c.key ? (
                <button
                  type="button"
                  onClick={() => c.key && onSort(c.key)}
                  className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground"
                >
                  {c.label}
                  {c.key === sort &&
                    (order === 'asc' ? (
                      <ArrowUp className="size-3" aria-hidden="true" />
                    ) : (
                      <ArrowDown className="size-3" aria-hidden="true" />
                    ))}
                </button>
              ) : (
                c.label
              )}
            </TableHead>
          ))}
          <TableHead className="w-8 px-0 sm:w-10 sm:px-3">
            <span className="sr-only">Acciones</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <AnimatePresence initial={false}>
          {items.map((lead) => (
            <LeadTableRow key={lead.id} lead={lead} canWrite={canWrite} />
          ))}
        </AnimatePresence>
      </TableBody>
    </Table>
  )
}

export function LeadTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y" aria-hidden="true">
      <div className="h-10" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
        <div key={i} className="flex h-[3.75rem] items-center gap-4 px-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-28" />
          </div>
          <Skeleton className="h-4 w-20" />
          <Skeleton className="hidden h-5 w-16 rounded-full md:block" />
          <Skeleton className="hidden h-5 w-8 sm:block" />
          <Skeleton className="hidden h-3.5 w-24 lg:block" />
          <Skeleton className="hidden h-3.5 w-20 sm:block" />
        </div>
      ))}
    </div>
  )
}
