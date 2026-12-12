import { X } from 'lucide-react'
import type { CatalogSearch } from '@/features/public-catalog/search'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { type Patch, priceSummary } from './filters'

/** Fichas de los filtros activos (encima del listado), cada una se quita con un clic. */
export function ActiveChips({
  search,
  onChange,
  onReset,
  className,
}: {
  search: CatalogSearch
  onChange: (p: Patch) => void
  onReset: () => void
  className?: string
}) {
  const chips: { key: string; label: string; clear: Patch }[] = []
  if (search.q) chips.push({ key: 'q', label: `“${search.q}”`, clear: { q: undefined } })
  if (search.operationType)
    chips.push({
      key: 'op',
      label: search.operationType === 'rent' ? 'En arriendo' : 'En venta',
      clear: { operationType: undefined },
    })
  if (search.propertyType)
    chips.push({
      key: 'type',
      label: PROPERTY_TYPE_LABELS[search.propertyType],
      clear: { propertyType: undefined },
    })
  if (search.city)
    chips.push({ key: 'city', label: search.city, clear: { city: undefined, zone: undefined } })
  if (search.zone) chips.push({ key: 'zone', label: search.zone, clear: { zone: undefined } })
  if (search.priceMin !== undefined || search.priceMax !== undefined)
    chips.push({
      key: 'price',
      label: priceSummary(search),
      clear: { priceMin: undefined, priceMax: undefined },
    })
  if (search.bedroomsMin)
    chips.push({
      key: 'bed',
      label: `${search.bedroomsMin}+ hab.`,
      clear: { bedroomsMin: undefined },
    })
  if (search.bathroomsMin)
    chips.push({
      key: 'bath',
      label: `${search.bathroomsMin}+ baños`,
      clear: { bathroomsMin: undefined },
    })
  if (search.parkingMin)
    chips.push({
      key: 'park',
      label: `${search.parkingMin}+ parq.`,
      clear: { parkingMin: undefined },
    })
  if (search.stratum)
    chips.push({ key: 'str', label: `Estrato ${search.stratum}`, clear: { stratum: undefined } })
  if (search.areaMin !== undefined || search.areaMax !== undefined)
    chips.push({
      key: 'area',
      label: `${search.areaMin ?? 0}–${search.areaMax ?? '∞'} m²`,
      clear: { areaMin: undefined, areaMax: undefined },
    })
  if (chips.length === 0) return null
  return (
    <ul className={cn('flex flex-wrap items-center gap-2', className)} aria-label="Filtros activos">
      {chips.map((c) => (
        <li key={c.key}>
          <button
            type="button"
            onClick={() => onChange(c.clear)}
            className="inline-flex h-8 max-w-[16rem] items-center gap-1.5 rounded-full border bg-card pr-2 pl-3 text-sm outline-none transition-colors hover:border-foreground/40 focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            <span className="truncate">{c.label}</span>
            <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">(quitar)</span>
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          onClick={onReset}
          className="h-8 rounded-full px-2 font-medium text-primary text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          Quitar todo
        </button>
      </li>
    </ul>
  )
}
