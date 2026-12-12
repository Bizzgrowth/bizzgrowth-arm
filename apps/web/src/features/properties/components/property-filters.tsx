import { OPERATION_TYPES, PROPERTY_STATUSES, PROPERTY_TYPES } from '@inmobiliaria/contracts'
import { LayoutGrid, List, SlidersHorizontal, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { CurrencyInput } from '@/components/shared/currency-input'
import { SortSelect } from '@/components/shared/list-controls'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { SEARCH_DEBOUNCE_MS } from '@/components/shared/use-debounced-value'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DataToolbar } from '@/components/ui/data-toolbar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { OPERATION_LABELS, PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { spring } from '@/motion/presets'
import { formatCOPShort } from '../format'
import { activeFilterCount, type PropertySearch, type PropertySort } from '../search'

const ALL = 'all'

const SORT_OPTIONS: { value: string; label: string; sort: PropertySort; order: 'asc' | 'desc' }[] =
  [
    { value: 'createdAt:desc', label: 'Más recientes', sort: 'createdAt', order: 'desc' },
    { value: 'updatedAt:desc', label: 'Actualizadas', sort: 'updatedAt', order: 'desc' },
    { value: 'price:asc', label: 'Precio: menor a mayor', sort: 'price', order: 'asc' },
    { value: 'price:desc', label: 'Precio: mayor a menor', sort: 'price', order: 'desc' },
    { value: 'viewCount:desc', label: 'Más visitadas', sort: 'viewCount', order: 'desc' },
    { value: 'title:asc', label: 'Título (A–Z)', sort: 'title', order: 'asc' },
  ]

export const CITY_SUGGESTIONS = [
  'Medellín',
  'Envigado',
  'Sabaneta',
  'Itagüí',
  'Bello',
  'Rionegro',
  'Bogotá',
  'Cali',
  'Barranquilla',
] as const

export type FilterPatch = Partial<PropertySearch>

/**
 * Filtros del listado de propiedades. Todo vive en la URL (`search`) y cada cambio la
 * reemplaza (sin apilar historial) y vuelve a la página 1.
 */
export function PropertyFilters({
  search,
  onChange,
  primary,
}: {
  search: PropertySearch
  onChange: (patch: FilterPatch) => void
  /** Acción principal ("Nueva propiedad"), al final de la barra. */
  primary?: ReactNode
}) {
  const sortValue = `${search.sort ?? 'createdAt'}:${search.order ?? (search.sort === 'title' ? 'asc' : 'desc')}`
  const advanced = [
    search.type,
    search.status,
    search.city,
    search.zone,
    search.min,
    search.max,
    search.beds,
    search.featured,
  ].filter((v) => v !== undefined).length

  return (
    <DataToolbar
      search={search.q ?? ''}
      onSearchChange={(q) => onChange({ q: q || undefined })}
      debounceMs={SEARCH_DEBOUNCE_MS}
      searchPlaceholder="Buscar por título, zona, código…"
      filters={
        <>
          <Select
            value={search.op ?? ALL}
            onValueChange={(v) =>
              onChange({ op: v === ALL ? undefined : (v as PropertySearch['op']) })
            }
          >
            <SelectTrigger className="w-[10.5rem]" aria-label="Operación">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Venta y arriendo</SelectItem>
              {OPERATION_TYPES.map((o) => (
                <SelectItem key={o} value={o}>
                  {OPERATION_LABELS[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <MoreFilters search={search} onChange={onChange} count={advanced} />
        </>
      }
      sort={
        <SortSelect
          value={sortValue}
          options={SORT_OPTIONS}
          onChange={(v) => {
            const opt = SORT_OPTIONS.find((o) => o.value === v)
            if (opt)
              onChange({
                sort: opt.sort === 'createdAt' ? undefined : opt.sort,
                order:
                  opt.order === (opt.sort === 'title' ? 'asc' : 'desc') ? undefined : opt.order,
              })
          }}
        />
      }
      view={
        <SegmentedControl
          label="Vista"
          value={search.view ?? 'grid'}
          onChange={(v) => onChange({ view: v === 'grid' ? undefined : v })}
          options={[
            { value: 'grid', label: 'Tarjetas', icon: LayoutGrid, iconOnly: true },
            { value: 'table', label: 'Lista', icon: List, iconOnly: true },
          ]}
        />
      }
      primary={primary}
      footer={<ActiveChips search={search} onChange={onChange} />}
    />
  )
}

function MoreFilters({
  search,
  onChange,
  count,
}: {
  search: PropertySearch
  onChange: (patch: FilterPatch) => void
  count: number
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<FilterPatch>({})
  useEffect(() => {
    if (open)
      setDraft({
        type: search.type,
        status: search.status,
        city: search.city,
        zone: search.zone,
        min: search.min,
        max: search.max,
        beds: search.beds,
        featured: search.featured,
      })
  }, [open, search])

  const invalidRange = draft.min !== undefined && draft.max !== undefined && draft.min > draft.max

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="gap-2">
          <SlidersHorizontal />
          Filtros
          {count > 0 && (
            <Badge className="h-5 min-w-5 justify-center px-1.5 tabular-nums">{count}</Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))]">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (invalidRange) return
            onChange(draft)
            setOpen(false)
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-type`}>Tipo de inmueble</Label>
              <Select
                value={draft.type ?? ALL}
                onValueChange={(v) =>
                  setDraft((d) => ({
                    ...d,
                    type: v === ALL ? undefined : (v as PropertySearch['type']),
                  }))
                }
              >
                <SelectTrigger id={`${id}-type`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos</SelectItem>
                  {PROPERTY_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {PROPERTY_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-status`}>Estado</Label>
              <Select
                value={draft.status ?? ALL}
                onValueChange={(v) =>
                  setDraft((d) => ({
                    ...d,
                    status: v === ALL ? undefined : (v as PropertySearch['status']),
                  }))
                }
              >
                <SelectTrigger id={`${id}-status`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos</SelectItem>
                  {PROPERTY_STATUSES.map((st) => (
                    <SelectItem key={st} value={st}>
                      {PROPERTY_STATUS_LABELS[st]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-city`}>Ciudad</Label>
              <Input
                id={`${id}-city`}
                list={`${id}-cities`}
                value={draft.city ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value || undefined }))}
                placeholder="Medellín"
              />
              <datalist id={`${id}-cities`}>
                {CITY_SUGGESTIONS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-zone`}>Zona o barrio</Label>
              <Input
                id={`${id}-zone`}
                value={draft.zone ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, zone: e.target.value || undefined }))}
                placeholder="Laureles"
              />
            </div>
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 font-medium text-sm">Precio (COP)</legend>
            <div className="grid grid-cols-2 gap-3">
              <CurrencyInput
                aria-label="Precio mínimo"
                placeholder="Mínimo"
                suffix=""
                value={draft.min}
                onChange={(v) => setDraft((d) => ({ ...d, min: v ?? undefined }))}
              />
              <CurrencyInput
                aria-label="Precio máximo"
                placeholder="Máximo"
                suffix=""
                value={draft.max}
                aria-invalid={invalidRange || undefined}
                onChange={(v) => setDraft((d) => ({ ...d, max: v ?? undefined }))}
              />
            </div>
            {invalidRange && (
              <p role="alert" className="text-destructive text-xs">
                El mínimo no puede ser mayor que el máximo
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              Con arriendo se filtra por el canon mensual.
            </p>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 font-medium text-sm">Habitaciones</legend>
            <div className="flex gap-1.5">
              {[undefined, 1, 2, 3, 4].map((n) => (
                <Button
                  key={n ?? 'any'}
                  type="button"
                  size="sm"
                  variant={draft.beds === n ? 'default' : 'outline'}
                  aria-pressed={draft.beds === n}
                  onClick={() => setDraft((d) => ({ ...d, beds: n }))}
                >
                  {n === undefined ? 'Todas' : `${n}+`}
                </Button>
              ))}
            </div>
          </fieldset>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-featured`}
              checked={draft.featured === true}
              onCheckedChange={(c) =>
                setDraft((d) => ({ ...d, featured: c === true || undefined }))
              }
            />
            <Label htmlFor={`${id}-featured`}>Solo destacadas</Label>
          </div>
          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                setDraft({
                  type: undefined,
                  status: undefined,
                  city: undefined,
                  zone: undefined,
                  min: undefined,
                  max: undefined,
                  beds: undefined,
                  featured: undefined,
                })
              }
            >
              Limpiar
            </Button>
            <Button type="submit" disabled={invalidRange}>
              Aplicar
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function ActiveChips({
  search,
  onChange,
}: {
  search: PropertySearch
  onChange: (patch: FilterPatch) => void
}) {
  const chips: { key: string; label: string; clear: FilterPatch }[] = []
  if (search.type)
    chips.push({
      key: 'type',
      label: PROPERTY_TYPE_LABELS[search.type],
      clear: { type: undefined },
    })
  if (search.op)
    chips.push({ key: 'op', label: OPERATION_LABELS[search.op], clear: { op: undefined } })
  if (search.status)
    chips.push({
      key: 'status',
      label: PROPERTY_STATUS_LABELS[search.status],
      clear: { status: undefined },
    })
  if (search.city) chips.push({ key: 'city', label: search.city, clear: { city: undefined } })
  if (search.zone) chips.push({ key: 'zone', label: search.zone, clear: { zone: undefined } })
  if (search.min !== undefined || search.max !== undefined)
    chips.push({
      key: 'price',
      label:
        search.min !== undefined && search.max !== undefined
          ? `${formatCOPShort(search.min)} – ${formatCOPShort(search.max)}`
          : search.min !== undefined
            ? `Desde ${formatCOPShort(search.min)}`
            : `Hasta ${formatCOPShort(search.max)}`,
      clear: { min: undefined, max: undefined },
    })
  if (search.beds)
    chips.push({ key: 'beds', label: `${search.beds}+ habitaciones`, clear: { beds: undefined } })
  if (search.featured)
    chips.push({ key: 'featured', label: 'Destacadas', clear: { featured: undefined } })

  const total = activeFilterCount(search)
  return (
    <AnimatePresence initial={false}>
      {total > 0 && (
        <m.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
          className="flex flex-wrap items-center gap-1.5"
          aria-label="Filtros activos"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {chips.map((c) => (
              <m.span
                key={c.key}
                layout
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.12 } }}
                transition={spring.layout}
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 font-medium text-primary text-xs"
              >
                {c.label}
                <button
                  type="button"
                  onClick={() => onChange(c.clear)}
                  className="flex size-5 items-center justify-center rounded-full hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  aria-label={`Quitar filtro ${c.label}`}
                >
                  <X className="size-3" />
                </button>
              </m.span>
            ))}
          </AnimatePresence>
          <Button
            variant="link"
            size="sm"
            className="h-6 px-1 text-xs"
            onClick={() =>
              onChange({
                type: undefined,
                op: undefined,
                status: undefined,
                city: undefined,
                zone: undefined,
                min: undefined,
                max: undefined,
                beds: undefined,
                featured: undefined,
              })
            }
          >
            Limpiar filtros
          </Button>
        </m.div>
      )}
    </AnimatePresence>
  )
}
