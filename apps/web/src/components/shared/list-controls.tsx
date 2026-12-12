import { ArrowUpDown, LayoutGrid, List } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { SegmentedControl, type SegmentOption } from './segmented-control'

/*
 * Controles comunes de la barra de herramientas de los listados (orden y vista), para que
 * todos los módulos usen el mismo tamaño, iconos y textos.
 */

export interface SortOption {
  value: string
  label: string
}

/** Selector de orden ("Ordenar por"). */
export function SortSelect({
  value,
  onChange,
  options,
  className,
}: {
  value: string
  onChange: (value: string) => void
  options: readonly SortOption[]
  className?: string
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn('w-[11.5rem] min-w-0', className)} aria-label="Ordenar por">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ArrowUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">
            <SelectValue />
          </span>
        </span>
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type ListView = 'grid' | 'table'

const VIEW_OPTIONS: readonly SegmentOption<ListView>[] = [
  { value: 'grid', label: 'Tarjetas', icon: LayoutGrid, iconOnly: true },
  { value: 'table', label: 'Lista', icon: List, iconOnly: true },
]

/** Conmutador Tarjetas / Lista (iconos con nombre accesible y `title`). */
export function ViewToggle({
  value,
  onChange,
  options = VIEW_OPTIONS,
}: {
  value: ListView
  onChange: (value: ListView) => void
  options?: readonly SegmentOption<ListView>[]
}) {
  return <SegmentedControl label="Vista" value={value} onChange={onChange} options={options} />
}
