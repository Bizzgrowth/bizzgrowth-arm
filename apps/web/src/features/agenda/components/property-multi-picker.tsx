import type { VisitScheduleProperty } from '@inmobiliaria/contracts'
import { House, Search, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { usePropertyOptions } from '@/features/properties/queries'

const label = (p: VisitScheduleProperty) =>
  p.propertyCode ? `${p.propertyCode} · ${p.title}` : p.title

/**
 * Propiedades que usan un horario de visitas: las elegidas como chips y una lista con
 * búsqueda en servidor para marcar más. Un proyecto con muchas unidades se arma una vez.
 */
export function PropertyMultiPicker({
  value,
  onChange,
}: {
  value: VisitScheduleProperty[]
  onChange: (next: VisitScheduleProperty[]) => void
}) {
  const [search, setSearch] = useState('')
  const options = usePropertyOptions(search)
  const id = useId()
  const selected = new Set(value.map((p) => p.id))
  const toggle = (p: VisitScheduleProperty) =>
    onChange(selected.has(p.id) ? value.filter((x) => x.id !== p.id) : [...value, p])

  return (
    <div className="grid gap-3">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Propiedades con este horario">
          {value.map((p) => (
            <li key={p.id}>
              <Badge variant="soft" className="max-w-64 gap-1.5 py-1 pr-1">
                <span className="truncate">{label(p)}</span>
                <button
                  type="button"
                  className="grid size-4 place-items-center rounded-full hover:bg-primary/15"
                  aria-label={`Quitar ${p.title}`}
                  onClick={() => toggle(p)}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por código, título o barrio"
          className="pl-9"
          aria-label="Buscar propiedades"
        />
      </div>
      <div className="max-h-56 overflow-y-auto rounded-xl border">
        {options.isPending ? (
          <div className="grid gap-2 p-3" role="status" aria-label="Cargando">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-5 w-2/3" />
          </div>
        ) : (options.data ?? []).length === 0 ? (
          <p className="p-3 text-muted-foreground text-sm">Sin resultados.</p>
        ) : (
          <ul className="divide-y">
            {(options.data ?? []).map((o) => {
              const p = { id: o.id, title: o.title, propertyCode: o.propertyCode ?? null }
              const cid = `${id}-${o.id}`
              return (
                <li key={o.id}>
                  <label
                    htmlFor={cid}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/50"
                  >
                    <Checkbox
                      id={cid}
                      checked={selected.has(o.id)}
                      onCheckedChange={() => toggle(p)}
                    />
                    <House className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm">{label(p)}</span>
                    {o.city && (
                      <span className="hidden shrink-0 text-muted-foreground text-xs sm:inline">
                        {[o.zone, o.city].filter(Boolean).join(', ')}
                      </span>
                    )}
                  </label>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
