import type { ReactNode } from 'react'
import type { CatalogOperation, CatalogSearch } from '@/features/public-catalog/search'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { MinChoice, NumberField, PriceRange, Segment, ToolbarSelect } from './fields'
import { ALL_TYPES, type Facets, OPERATION_OPTIONS, type Patch } from './filters'

/** Bloque del panel con su título (los grupos se separan con una línea, patrón Fincaraíz). */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 py-5 first:pt-0 last:pb-0">
      <h3 className="font-semibold text-sm">{title}</h3>
      {children}
    </section>
  )
}

/**
 * TODOS los filtros en una columna. Lo comparten la columna fija de escritorio y el panel
 * inferior del celular: mismos controles, mismo orden y mismos textos en los dos. Cada cambio se
 * aplica al momento (la URL y el conteo se actualizan solos).
 */
export function FiltersPanel({
  search,
  facets,
  onChange,
  className,
}: {
  search: CatalogSearch
  facets: Facets | undefined
  onChange: (p: Patch) => void
  className?: string
}) {
  const types = facets?.propertyTypes.length
    ? ALL_TYPES.filter((t) => facets.propertyTypes.includes(t))
    : ALL_TYPES
  const strata = facets?.strata.length ? facets.strata : [1, 2, 3, 4, 5, 6]
  return (
    <div className={cn('grid divide-y', className)}>
      <Group title="Operación">
        <Segment<CatalogOperation>
          label="Operación"
          value={search.operationType}
          options={OPERATION_OPTIONS}
          onChange={(v) => onChange({ operationType: v })}
        />
      </Group>
      <Group title="Tipo de inmueble">
        <fieldset className="grid grid-cols-2 gap-1.5">
          <legend className="sr-only">Tipo de inmueble</legend>
          {[undefined, ...types].map((t) => {
            const active = t === search.propertyType
            return (
              <button
                key={t ?? 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => onChange({ propertyType: t })}
                className={cn(
                  'h-10 truncate rounded-lg border px-3 text-left font-medium text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30',
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-input bg-card hover:border-foreground/40',
                )}
              >
                {t ? PROPERTY_TYPE_LABELS[t] : 'Todos'}
              </button>
            )
          })}
        </fieldset>
      </Group>
      <Group title={search.operationType === 'rent' ? 'Canon mensual' : 'Precio'}>
        <PriceRange search={search} onChange={onChange} />
      </Group>
      <Group title="Espacios">
        <MinChoice
          label="Habitaciones"
          max={4}
          value={search.bedroomsMin}
          onChange={(v) => onChange({ bedroomsMin: v })}
        />
        <MinChoice
          label="Baños"
          max={4}
          value={search.bathroomsMin}
          onChange={(v) => onChange({ bathroomsMin: v })}
        />
        <MinChoice
          label="Parqueaderos"
          max={3}
          value={search.parkingMin}
          onChange={(v) => onChange({ parkingMin: v })}
        />
      </Group>
      <Group title="Área">
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="Desde"
            suffix="m²"
            value={search.areaMin}
            onCommit={(v) => onChange({ areaMin: v })}
          />
          <NumberField
            label="Hasta"
            suffix="m²"
            value={search.areaMax}
            onCommit={(v) => onChange({ areaMax: v })}
          />
        </div>
      </Group>
      <Group title="Ubicación">
        <div className="grid grid-cols-2 gap-3">
          <ToolbarSelect
            hideLabel={false}
            label="Ciudad"
            placeholder="Todas"
            value={search.city}
            options={(facets?.cities ?? []).map((c) => ({ value: c, label: c }))}
            onChange={(v) => onChange({ city: v, zone: undefined })}
          />
          <ToolbarSelect
            hideLabel={false}
            label="Barrio o zona"
            placeholder="Todos"
            value={search.zone}
            options={(facets?.zones ?? []).map((z) => ({ value: z, label: z }))}
            onChange={(v) => onChange({ zone: v })}
          />
        </div>
        <ToolbarSelect
          hideLabel={false}
          label="Estrato"
          placeholder="Todos"
          value={search.stratum === undefined ? undefined : String(search.stratum)}
          options={strata.map((s) => ({ value: String(s), label: `Estrato ${s}` }))}
          onChange={(v) => onChange({ stratum: v ? Number(v) : undefined })}
        />
      </Group>
    </div>
  )
}
