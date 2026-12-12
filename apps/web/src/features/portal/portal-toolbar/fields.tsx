import type { List } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { CatalogSearch } from '@/features/public-catalog/search'
import { cn } from '@/lib/utils'
import { ALL, digits, grouped, type Patch } from './filters'

/** Número con separador de miles mientras se escribe; confirma al salir o con Enter. */
export function NumberField({
  label,
  value,
  onCommit,
  prefix,
  suffix,
}: {
  label: string
  value: number | undefined
  onCommit: (v: number | undefined) => void
  prefix?: string
  suffix?: string
}) {
  const id = useId()
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  useEffect(() => setDraft(value === undefined ? '' : String(value)), [value])
  const commit = () => {
    const next = draft ? Number(draft) : undefined
    if (next !== value) onCommit(next)
  }
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </Label>
      <div className="flex h-10 min-w-0 items-center gap-1.5 rounded-lg border border-input bg-card px-3 text-sm shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20">
        {prefix && <span className="text-muted-foreground">{prefix}</span>}
        <input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Sin límite"
          value={grouped(draft)}
          onChange={(e) => setDraft(digits(e.target.value).slice(0, 13))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-muted-foreground"
        />
        {suffix && <span className="text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  )
}

export function ToolbarSelect({
  label,
  value,
  placeholder,
  options,
  onChange,
  className,
  hideLabel = true,
}: {
  label: string
  value: string | undefined
  placeholder: string
  options: { value: string; label: string }[]
  onChange: (v: string | undefined) => void
  className?: string
  hideLabel?: boolean
}) {
  const id = useId()
  return (
    // `minmax(0,1fr)`: el selector puede encoger por debajo del ancho de su texto (móvil).
    <div className={cn('grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5', className)}>
      <Label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-muted-foreground text-xs'}>
        {label}
      </Label>
      <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
        <SelectTrigger id={id} className={cn(value && 'border-foreground/40 font-medium')}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{placeholder}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Botones "1+ 2+ 3+ 4+" en una fila (habitaciones, baños, parqueaderos). */
export function MinChoice({
  label,
  value,
  max,
  onChange,
}: {
  label: string
  value: number | undefined
  max: number
  onChange: (v: number | undefined) => void
}) {
  const options = [undefined, ...Array.from({ length: max }, (_, i) => i + 1)]
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-muted-foreground text-xs">{label}</legend>
      {/* «Todas» a su ancho (con aire); los números se reparten el resto por igual. */}
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `auto repeat(${max}, minmax(0, 1fr))` }}
      >
        {options.map((n) => {
          const active = n === value
          return (
            <button
              key={n ?? 'any'}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(n)}
              className={cn(
                'h-10 rounded-lg border px-3 font-medium text-sm tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30',
                active
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-input bg-card hover:border-foreground/40',
              )}
            >
              {n === undefined ? 'Todas' : `${n}+`}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

export function PriceRange({
  search,
  onChange,
}: {
  search: CatalogSearch
  onChange: (p: Patch) => void
}) {
  const rent = search.operationType === 'rent'
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberField
        label={rent ? 'Canon desde' : 'Precio desde'}
        prefix="$"
        value={search.priceMin}
        onCommit={(v) => onChange({ priceMin: v })}
      />
      <NumberField
        label={rent ? 'Canon hasta' : 'Precio hasta'}
        prefix="$"
        value={search.priceMax}
        onCommit={(v) => onChange({ priceMax: v })}
      />
    </div>
  )
}

/** Segmento con estado visible (fondo sólido en el activo). Lo usan la operación y la vista. */
export function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  labelsFrom,
  onIntent,
}: {
  label: string
  value: T | undefined
  options: { value: T | undefined; label: string; icon?: typeof List }[]
  onChange: (v: T | undefined) => void
  className?: string
  /** Por debajo de ese ancho solo se ve el icono (el texto queda para lectores de pantalla). */
  labelsFrom?: 'xl'
  /** Al acercar el puntero o el foco (p. ej. precargar el mapa antes de elegir «Mapa»). */
  onIntent?: () => void
}) {
  return (
    <fieldset
      className={cn('flex h-10 shrink-0 gap-0.5 rounded-lg border bg-card p-0.5', className)}
    >
      <legend className="sr-only">{label}</legend>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={o.label}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className={cn(
              'inline-flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 font-medium text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30',
              active
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {o.icon && <o.icon className="size-4 shrink-0" aria-hidden="true" />}
            <span className={cn(labelsFrom && o.icon && 'max-xl:sr-only')}>{o.label}</span>
          </button>
        )
      })}
    </fieldset>
  )
}
