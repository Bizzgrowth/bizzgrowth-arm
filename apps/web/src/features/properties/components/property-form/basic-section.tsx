import { canChangePropertyStatus, PROPERTY_STATUSES, PROPERTY_TYPES } from '@inmobiliaria/contracts'
import { Controller } from 'react-hook-form'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { PROPERTY_STATUS_LABELS, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import type { propertyCompleteness } from '../../completeness'
import { type PropertyFormApi, Section } from './form-section'

export function BasicSection({
  form,
  editing,
  completeness,
}: {
  form: PropertyFormApi
  editing: boolean
  completeness: ReturnType<typeof propertyCompleteness>
}) {
  const { errors, defaultValues } = form.formState
  // Al editar, a «Reservada» solo se llega desde «Activa» (al crear se puede elegir).
  const saved = editing ? defaultValues?.status : undefined
  return (
    <Section id="basico" title="Información básica">
      <FormField label="Título" error={errors.title?.message}>
        <Input
          {...form.register('title')}
          placeholder="Apartamento moderno con vista en El Poblado"
          maxLength={200}
        />
      </FormField>
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <Controller
          control={form.control}
          name="propertyType"
          render={({ field }) => (
            <FormField label="Tipo de inmueble" error={errors.propertyType?.message}>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger onBlur={field.onBlur}>
                  <SelectValue placeholder="Selecciona" />
                </SelectTrigger>
                <SelectContent>
                  {PROPERTY_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {PROPERTY_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="status"
          render={({ field }) => (
            <FormField
              label="Estado"
              description={
                field.value === 'reserved'
                  ? 'Sigue en el portal con la cinta «Reservada», sin solicitudes de visita.'
                  : field.value === 'active' && !completeness.complete
                    ? 'Visible en el catálogo aunque la ficha esté incompleta.'
                    : undefined
              }
            >
              <Select value={field.value ?? 'active'} onValueChange={field.onChange}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROPERTY_STATUSES.map((s) => {
                    const blocked = saved !== undefined && !canChangePropertyStatus(saved, s)
                    return (
                      <SelectItem key={s} value={s} disabled={blocked}>
                        {PROPERTY_STATUS_LABELS[s]}
                        {blocked && (
                          <span className="text-muted-foreground text-xs">
                            {' '}
                            · solo desde Activa
                          </span>
                        )}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
      </div>
      <Controller
        control={form.control}
        name="description"
        render={({ field }) => (
          <FormField
            label="Descripción"
            description={`${(field.value ?? '').length}/10.000 caracteres`}
          >
            <Textarea
              {...field}
              value={field.value ?? ''}
              rows={5}
              maxLength={10_000}
              placeholder="Describe lo mejor del inmueble: vista, iluminación, cercanías…"
            />
          </FormField>
        )}
      />
      <div className="grid items-start gap-5 sm:grid-cols-2">
        <FormField
          label="Código"
          description={editing ? undefined : 'Opcional: se asigna automáticamente (PROP-00001).'}
          error={errors.propertyCode?.message}
        >
          <Input
            {...form.register('propertyCode', {
              setValueAs: (v: string) => (v?.trim() ? v.trim().toUpperCase() : null),
            })}
            placeholder="PROP-00001"
          />
        </FormField>
        <Controller
          control={form.control}
          name="isFeatured"
          render={({ field }) => (
            // Mismo esquema que «Código» (etiqueta arriba, fila de 40 px): la etiqueta queda
            // a la altura de la suya y el interruptor a la del campo (antes la caja bajaba con la
            // ayuda del vecino).
            <div className="grid content-start gap-2">
              <Label htmlFor="isFeatured">Destacada</Label>
              <div className="flex h-10 items-center gap-3">
                <Switch
                  id="isFeatured"
                  checked={!!field.value}
                  onCheckedChange={field.onChange}
                  aria-describedby="isFeatured-desc"
                />
                <span id="isFeatured-desc" className="text-muted-foreground text-sm">
                  Aparece primero en el catálogo
                </span>
              </div>
            </div>
          )}
        />
      </div>
    </Section>
  )
}
