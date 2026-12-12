import { Controller } from 'react-hook-form'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { AmenitiesPicker } from '../amenities-picker'
import { type PropertyFormApi, Section } from './form-section'

const numberOrNull = (v: unknown) => (v === '' || v === null ? null : Number(v))

/** Cantidades enteras de 0 a 100 (habitaciones, parqueaderos, depósitos). */
const COUNT = { type: 'number', inputMode: 'numeric', min: 0, max: 100 } as const

export function FeaturesSection({ form }: { form: PropertyFormApi }) {
  const { errors } = form.formState
  return (
    <Section id="caracteristicas" title="Características">
      {/* Las cuatro cantidades en una fila (2 × 2 en móvil); depósitos junto a parqueaderos. */}
      <div className="grid grid-cols-2 items-start gap-5 sm:grid-cols-4">
        <FormField label="Habitaciones" error={errors.bedrooms?.message}>
          <Input {...COUNT} {...form.register('bedrooms', { valueAsNumber: true })} />
        </FormField>
        <FormField label="Baños" error={errors.bathrooms?.message}>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            max={99}
            step={0.5}
            {...form.register('bathrooms', { valueAsNumber: true })}
          />
        </FormField>
        <FormField label="Parqueaderos" error={errors.parkingSpots?.message}>
          <Input {...COUNT} {...form.register('parkingSpots', { valueAsNumber: true })} />
        </FormField>
        <FormField
          label="Depósitos"
          description="Cuartos útiles"
          error={errors.storageRooms?.message}
        >
          <Input {...COUNT} {...form.register('storageRooms', { valueAsNumber: true })} />
        </FormField>
      </div>
      <div className="grid grid-cols-2 items-start gap-5 sm:grid-cols-3">
        <FormField label="Área total (m²)" error={errors.totalArea?.message}>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            {...form.register('totalArea', { setValueAs: numberOrNull })}
          />
        </FormField>
        <FormField label="Área construida (m²)" error={errors.builtArea?.message}>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            {...form.register('builtArea', { setValueAs: numberOrNull })}
          />
        </FormField>
        <FormField label="Año de construcción" error={errors.yearBuilt?.message}>
          <Input
            type="number"
            inputMode="numeric"
            min={1800}
            max={2100}
            {...form.register('yearBuilt', { setValueAs: numberOrNull })}
          />
        </FormField>
      </div>
      <Controller
        control={form.control}
        name="amenities"
        render={({ field }) => (
          <div className="grid gap-2">
            <span className="font-medium text-sm">Amenidades</span>
            <AmenitiesPicker value={field.value ?? []} onChange={field.onChange} />
          </div>
        )}
      />
    </Section>
  )
}
