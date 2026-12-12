import { zodResolver } from '@hookform/resolvers/zod'
import type { LeadDetail, LeadPreferences, LeadSource, LeadStatus } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Controller, type Resolver, useForm, useWatch } from 'react-hook-form'
import { ChipInput } from '@/components/shared/chip-input'
import { CurrencyInput } from '@/components/shared/currency-input'
import { PhoneInput } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { assistantClearanceRef } from '@/features/assistant/clearance'
import { useAssignableTeam } from '@/features/properties/team'
import { isApiError } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import {
  emptyLeadForm,
  type LeadFormInput,
  type LeadFormOutput,
  leadEditFormSchema,
  leadFormSchema,
  leadToForm,
} from '../form-schema'
import {
  OPERATION_LABEL,
  PROPERTY_TYPE_LABEL,
  SOURCE_LABEL,
  STATUS_LABEL,
  URGENCY_LABEL,
} from '../labels'
import { LEAD_STATUS_ORDER } from '../search'
import { LEAD_CITIES, zonesFor } from '../zones'
import { LeadAuthorizationField } from './lead-authorization-field'

const NONE = '__none__'
const NOTES_MAX = 10_000
type PropertyTypeKey = keyof typeof PROPERTY_TYPE_LABEL

function Section({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-5 sm:grid-cols-2">{children}</CardContent>
    </Card>
  )
}

/**
 * Formulario de lead (crear y editar). `onSubmit` recibe los valores ya validados con el
 * esquema de contracts; si lanza un 409 (teléfono existente) se marca el campo.
 */
export function LeadForm({
  lead,
  onSubmit,
  cancelTo,
}: {
  lead?: LeadDetail
  onSubmit: (values: LeadFormOutput) => Promise<void>
  cancelTo: { to: '/leads' } | { to: '/leads/$id'; params: { id: string } }
}) {
  const { members } = useAssignableTeam()
  const form = useForm<LeadFormInput, unknown, LeadFormOutput>({
    resolver: zodResolver(lead ? leadEditFormSchema : leadFormSchema) as Resolver<
      LeadFormInput,
      unknown,
      LeadFormOutput
    >,
    defaultValues: lead ? leadToForm(lead) : emptyLeadForm(),
    mode: 'onTouched',
  })
  const { errors, isSubmitting } = form.formState
  const city = useWatch({ control: form.control, name: 'preferences.city' })
  const notes = useWatch({ control: form.control, name: 'notes' }) ?? ''

  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(values)
    } catch (e) {
      if (isApiError(e) && e.status === 409) {
        form.setError('phone', { message: 'Ya existe un lead con ese teléfono' })
        form.setFocus('phone')
        return
      }
      const { toast } = await import('@/lib/toast')
      toast.error(isApiError(e) ? e.message : 'No se pudo guardar el lead')
    }
  })

  const setPref = <K extends keyof LeadPreferences>(key: K, value: LeadPreferences[K]) =>
    form.setValue(
      'preferences',
      { ...form.getValues('preferences'), [key]: value },
      { shouldDirty: true },
    )

  return (
    <form onSubmit={submit} noValidate className="grid gap-6">
      <datalist id="lead-cities">
        {LEAD_CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <Section
        title="Contacto"
        description={
          lead?.phoneHidden
            ? 'WhatsApp oculta el número de este cliente. Si lo obtienes por otra vía, escríbelo: si ya es de otro cliente, se unen sin perder nada.'
            : 'Con el teléfono el Empleado IA lo reconoce en WhatsApp.'
        }
      >
        <Controller
          control={form.control}
          name="phone"
          render={({ field }) => (
            <FormField
              label={lead && !lead.phone ? 'Teléfono (opcional)' : 'Teléfono'}
              error={errors.phone?.message}
            >
              <PhoneInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
            </FormField>
          )}
        />
        <FormField label="Nombre" error={errors.name?.message}>
          <Input {...form.register('name')} placeholder="Ej. Daniela Cárdenas" autoComplete="off" />
        </FormField>
        <FormField label="Correo (opcional)" error={errors.email?.message}>
          <Input
            type="email"
            {...form.register('email')}
            placeholder="cliente@correo.com"
            autoComplete="off"
          />
        </FormField>
        <Controller
          control={form.control}
          name="source"
          render={({ field }) => (
            <FormField label="Origen" error={errors.source?.message}>
              <Select value={field.value} onValueChange={(v) => field.onChange(v as LeadSource)}>
                <SelectTrigger aria-label="Origen">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SOURCE_LABEL) as LeadSource[]).map((s) => (
                    <SelectItem key={s} value={s}>
                      {SOURCE_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
      </Section>

      <Section title="Seguimiento">
        <Controller
          control={form.control}
          name="status"
          render={({ field }) => (
            <FormField label="Estado" error={errors.status?.message}>
              <Select value={field.value} onValueChange={(v) => field.onChange(v as LeadStatus)}>
                <SelectTrigger aria-label="Estado">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_STATUS_ORDER.map((s) => (
                    <SelectItem key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="assignedTo"
          render={({ field }) => (
            <FormField label="Asesor asignado" error={errors.assignedTo?.message}>
              <Select
                value={field.value ?? NONE}
                onValueChange={(v) => field.onChange(v === NONE ? null : v)}
              >
                <SelectTrigger aria-label="Asesor asignado">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin asignar</SelectItem>
                  {members.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
        <FormField
          label="Puntaje (0–100)"
          description="Lo recalcula la API con la actividad del lead."
          error={errors.score?.message}
        >
          <Input
            type="number"
            inputMode="numeric"
            className="w-24"
            min={0}
            max={100}
            {...form.register('score', { valueAsNumber: true })}
          />
        </FormField>
      </Section>

      <Section
        title="Preferencias de búsqueda"
        description="El Empleado IA usa estos datos para sugerir inmuebles."
      >
        <FormField label="Operación">
          <Select
            value={form.watch('preferences.operation_type') ?? NONE}
            onValueChange={(v) =>
              setPref('operation_type', v === NONE ? undefined : (v as 'sale' | 'rent'))
            }
          >
            <SelectTrigger aria-label="Operación">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin preferencia</SelectItem>
              <SelectItem value="sale">{OPERATION_LABEL.sale}</SelectItem>
              <SelectItem value="rent">{OPERATION_LABEL.rent}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Urgencia">
          <Select
            value={form.watch('preferences.urgency') ?? NONE}
            onValueChange={(v) =>
              setPref('urgency', v === NONE ? undefined : (v as 'low' | 'medium' | 'high'))
            }
          >
            <SelectTrigger aria-label="Urgencia">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin definir</SelectItem>
              {(['low', 'medium', 'high'] as const).map((u) => (
                <SelectItem key={u} value={u}>
                  {URGENCY_LABEL[u]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <div className="grid gap-2 sm:col-span-2">
          <span className="font-medium text-sm" id="lead-types-label">
            Tipos de inmueble
          </span>
          <Controller
            control={form.control}
            name="preferences.property_type"
            render={({ field }) => {
              const value = field.value ?? []
              return (
                // biome-ignore lint/a11y/useSemanticElements: grupo de botones conmutables
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-labelledby="lead-types-label"
                >
                  {(Object.keys(PROPERTY_TYPE_LABEL) as PropertyTypeKey[]).map((t) => {
                    const on = value.includes(t)
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          const next = on ? value.filter((x) => x !== t) : [...value, t]
                          field.onChange(next.length ? next : undefined)
                        }}
                        className={cn(
                          'rounded-full border px-3 py-1.5 font-medium text-sm transition-[background-color,border-color,color,scale] duration-200 active:scale-95',
                          on
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'bg-card text-muted-foreground hover:border-ring/40 hover:text-foreground',
                        )}
                      >
                        {PROPERTY_TYPE_LABEL[t]}
                      </button>
                    )
                  })}
                </div>
              )
            }}
          />
        </div>
        <Controller
          control={form.control}
          name="preferences.budget_min"
          render={({ field }) => (
            <FormField label="Presupuesto mínimo" error={errors.preferences?.budget_min?.message}>
              <CurrencyInput
                value={field.value}
                onChange={(v) => field.onChange(v ?? undefined)}
                onBlur={field.onBlur}
                placeholder="0"
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="preferences.budget_max"
          render={({ field }) => (
            <FormField label="Presupuesto máximo" error={errors.preferences?.budget_max?.message}>
              <CurrencyInput
                value={field.value}
                onChange={(v) => field.onChange(v ?? undefined)}
                onBlur={() => {
                  field.onBlur()
                  void form.trigger('preferences')
                }}
                placeholder="0"
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="preferences.bedrooms_min"
          render={({ field }) => (
            <FormField
              label="Habitaciones mínimas"
              error={errors.preferences?.bedrooms_min?.message}
            >
              <Input
                type="number"
                inputMode="numeric"
                className="w-24"
                min={0}
                max={20}
                value={field.value ?? ''}
                onBlur={field.onBlur}
                onChange={(e) =>
                  field.onChange(e.target.value === '' ? undefined : Number(e.target.value))
                }
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="preferences.city"
          render={({ field }) => (
            <FormField label="Ciudad" error={errors.preferences?.city?.message}>
              <Input
                list="lead-cities"
                value={field.value ?? ''}
                onBlur={field.onBlur}
                onChange={(e) => field.onChange(e.target.value || undefined)}
                placeholder="Medellín, Envigado, Bogotá…"
                autoComplete="off"
              />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="preferences.zones"
          render={({ field }) => (
            <FormField
              label="Zonas de interés"
              className="sm:col-span-2"
              description={
                city ? `Sugerencias para ${city}` : 'Elige una ciudad para ver sugerencias'
              }
              error={errors.preferences?.zones?.message}
            >
              <ChipInput
                value={field.value ?? []}
                onChange={(v) => field.onChange(v.length ? v : undefined)}
                suggestions={zonesFor(city)}
                maxItems={30}
                maxLength={120}
                placeholder="Escribe una zona y presiona Enter"
                label="zona"
              />
            </FormField>
          )}
        />
      </Section>

      <Section title="Notas y etiquetas">
        <Controller
          control={form.control}
          name="tags"
          render={({ field }) => (
            <FormField
              label="Etiquetas"
              className="sm:col-span-2"
              description="Palabras cortas para agrupar leads (p. ej. «crédito aprobado», «mascota»)."
              error={errors.tags?.message}
            >
              <ChipInput
                value={field.value ?? []}
                onChange={field.onChange}
                maxItems={30}
                maxLength={40}
                label="etiqueta"
              />
            </FormField>
          )}
        />
        <FormField
          label="Notas internas"
          className="sm:col-span-2"
          error={errors.notes?.message}
          description={`${String(notes).length.toLocaleString('es-CO')}/${NOTES_MAX.toLocaleString('es-CO')} caracteres`}
        >
          <Textarea
            rows={4}
            maxLength={NOTES_MAX}
            {...form.register('notes')}
            placeholder="Lo que el equipo debe saber de este cliente…"
          />
        </FormField>
      </Section>

      {!lead && (
        <Controller
          control={form.control}
          name="dataAuthorization"
          render={({ field }) => (
            <LeadAuthorizationField
              checked={field.value === true}
              onCheckedChange={field.onChange}
              error={errors.dataAuthorization?.message}
            />
          )}
        />
      )}

      <div
        ref={assistantClearanceRef}
        className="sticky bottom-0 z-10 -mx-4 flex justify-end gap-2 border-t bg-background/85 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-4"
      >
        <Button variant="outline" asChild>
          <Link {...cancelTo}>Cancelar</Link>
        </Button>
        <Button type="submit" loading={isSubmitting}>
          {lead ? 'Guardar cambios' : 'Crear lead'}
        </Button>
      </div>
    </form>
  )
}
