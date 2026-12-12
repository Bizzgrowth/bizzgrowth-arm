import type { GeoPlace, LocationPrecision } from '@inmobiliaria/contracts'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { LocationPicker } from '@/features/maps/location-picker'
import { CITY_SUGGESTIONS } from '../property-filters'
import { type PropertyFormApi, Section } from './form-section'

export function LocationSection({
  form,
  lat,
  lng,
  precision,
  city,
  state,
  fillEmptyAddress,
  seed,
}: {
  form: PropertyFormApi
  lat: number | null
  lng: number | null
  precision: LocationPrecision
  /** Ciudad y departamento escritos: el buscador del mapa se restringe a ese municipio. */
  city: string
  state: string
  fillEmptyAddress: (place: GeoPlace, typed?: string) => void
  seed?: string
}) {
  const { errors } = form.formState
  return (
    <Section id="ubicacion" title="Ubicación">
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <FormField label="Ciudad" error={errors.city?.message}>
          <Input
            {...form.register('city')}
            list="property-cities"
            placeholder="Medellín"
            autoComplete="address-level2"
          />
        </FormField>
        <datalist id="property-cities">
          {CITY_SUGGESTIONS.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <FormField label="Departamento" error={errors.state?.message}>
          <Input
            {...form.register('state')}
            placeholder="Antioquia"
            autoComplete="address-level1"
          />
        </FormField>
        <FormField label="Zona o barrio" error={errors.zone?.message}>
          <Input {...form.register('zone')} placeholder="Laureles" />
        </FormField>
        <FormField
          label="Dirección"
          description="No se muestra completa en el catálogo."
          error={errors.address?.message}
        >
          <Input
            {...form.register('address')}
            placeholder="Cra. 70 #44-21"
            autoComplete="street-address"
          />
        </FormField>
      </div>
      <LocationPicker
        lat={lat}
        lng={lng}
        precision={precision}
        city={city}
        state={state}
        onChange={(la, ln) => {
          form.setValue('latitude', la, { shouldDirty: true })
          form.setValue('longitude', ln, { shouldDirty: true })
        }}
        onPrecisionChange={(p) => form.setValue('locationPrecision', p, { shouldDirty: true })}
        onAddress={(place, typed) => fillEmptyAddress(place, typed)}
        seed={seed}
      />
    </Section>
  )
}
