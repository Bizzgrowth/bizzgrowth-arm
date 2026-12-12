import { useState } from 'react'
import { Controller } from 'react-hook-form'
import { EntityPicker } from '@/components/shared/entity-picker'
import { formatPhone } from '@/components/shared/phone-input'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useOwnerOptions } from '../../queries'
import { useAssignableTeam } from '../../team'
import { NONE, type PropertyFormApi, Section } from './form-section'

export function ContactsSection({
  form,
  ownerLabel,
}: {
  form: PropertyFormApi
  ownerLabel?: string
}) {
  const { errors } = form.formState
  return (
    <Section
      id="contactos"
      title="Propietario y asesor"
      description="Elige un propietario existente; se gestionan en Propietarios."
    >
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Controller
          control={form.control}
          name="ownerId"
          render={({ field }) => (
            <FormField label="Propietario" error={errors.ownerId?.message}>
              <OwnerPicker
                value={typeof field.value === 'string' ? field.value : null}
                onChange={field.onChange}
                initialLabel={ownerLabel}
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="contactForVisits"
          render={({ field }) => (
            <FormField
              label="Asesor para visitas"
              description="Recibe las citas de esta propiedad."
            >
              <AdvisorSelect
                value={typeof field.value === 'string' ? field.value : null}
                onChange={field.onChange}
              />
            </FormField>
          )}
        />
      </div>
    </Section>
  )
}

function OwnerPicker({
  value,
  onChange,
  initialLabel,
  ...aria
}: {
  value: string | null
  onChange: (v: string | null) => void
  initialLabel?: string
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  const [search, setSearch] = useState('')
  const { data = [], isFetching } = useOwnerOptions(search)
  return (
    <EntityPicker
      {...aria}
      title="Propietario"
      value={value}
      onChange={(v) => onChange(v)}
      selectedLabel={initialLabel ?? 'Propietario seleccionado'}
      search={search}
      onSearchChange={setSearch}
      loading={isFetching}
      clearable
      placeholder="Sin propietario"
      searchPlaceholder="Buscar por nombre o teléfono…"
      emptyText="No hay propietarios con ese criterio"
      options={data.map((o) => ({
        value: o.id,
        label: o.name,
        description: `${formatPhone(o.phone)}${o.propertyCount ? ` · ${o.propertyCount} inmuebles` : ''}`,
      }))}
    />
  )
}

function AdvisorSelect({
  value,
  onChange,
  ...aria
}: {
  value: string | null
  onChange: (v: string | null) => void
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  const { members, isLoading } = useAssignableTeam()
  return (
    <Select
      value={value ?? NONE}
      onValueChange={(v) => onChange(v === NONE ? null : v)}
      disabled={isLoading}
    >
      <SelectTrigger {...aria}>
        <SelectValue placeholder="Cargando equipo…" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>Sin asesor asignado</SelectItem>
        {members.map((u) => (
          <SelectItem key={u.id} value={u.id}>
            {u.fullName}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
