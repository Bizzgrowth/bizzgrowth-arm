import { zodResolver } from '@hookform/resolvers/zod'
import { type OwnerCreateInput, type OwnerDetail, ownerCreateSchema } from '@inmobiliaria/contracts'
import { Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId } from 'react'
import { Controller, type UseFormReturn, useFieldArray, useForm } from 'react-hook-form'
import type { z } from 'zod'
import { PhoneInput } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import {
  CONTACT_PREFERENCE_META,
  CONTACT_PREFERENCE_ORDER,
  type ContactPreference,
} from './contact-preference'

export type OwnerFormInput = z.input<typeof ownerCreateSchema>
export type OwnerForm = UseFormReturn<OwnerFormInput, unknown, OwnerCreateInput>

export const MAX_CONTACT_PHONES = 10
export const PHONE_LABEL_SUGGESTIONS = [
  'Celular',
  'Oficina',
  'Casa',
  'Esposo(a)',
  'Administración',
] as const

export function ownerToFormValues(owner?: OwnerDetail): OwnerFormInput {
  return {
    name: owner?.name ?? '',
    phone: owner?.phone ?? '',
    email: owner?.email ?? '',
    contactPhones: owner?.contactPhones.map((p) => ({ ...p })) ?? [],
    contactPreference: owner?.contactPreference ?? ['whatsapp'],
    availabilityNotes: owner?.availabilityNotes ?? '',
    requiresVisitApproval: owner?.requiresVisitApproval ?? false,
  }
}

/**
 * Formulario de propietario (crear/editar). Incluye el editor de teléfonos adicionales con
 * etiqueta (O-2) y el teléfono principal con indicativo separado (O-1).
 */
export function OwnerFormFields({
  owner,
  formId,
  onSubmit,
  disabled = false,
}: {
  owner?: OwnerDetail
  formId: string
  onSubmit: (values: OwnerCreateInput, form: OwnerForm) => void | Promise<void>
  disabled?: boolean
}) {
  const form: OwnerForm = useForm<OwnerFormInput, unknown, OwnerCreateInput>({
    resolver: zodResolver(ownerCreateSchema),
    defaultValues: ownerToFormValues(owner),
    mode: 'onTouched',
  })
  const { errors } = form.formState
  const phones = useFieldArray({ control: form.control, name: 'contactPhones' })
  const listId = useId()

  return (
    <form
      id={formId}
      noValidate
      onSubmit={form.handleSubmit((values) => onSubmit(values, form))}
      className="grid gap-5"
    >
      <fieldset disabled={disabled} className="grid gap-5">
        <FormField label="Nombre" error={errors.name?.message}>
          <Input
            autoComplete="name"
            placeholder="Nombre o razón social"
            {...form.register('name')}
          />
        </FormField>

        <div className="grid gap-5 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="phone"
            render={({ field }) => (
              <FormField label="Teléfono principal" error={errors.phone?.message}>
                <PhoneInput
                  value={typeof field.value === 'string' ? field.value : ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                />
              </FormField>
            )}
          />
          <FormField label="Correo (opcional)" error={errors.email?.message}>
            <Input
              type="email"
              autoComplete="email"
              placeholder="propietario@correo.com"
              {...form.register('email')}
            />
          </FormField>
        </div>

        <section aria-labelledby={`${listId}-phones`} className="grid gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="grid gap-0.5">
              <h3 id={`${listId}-phones`} className="font-medium text-sm">
                Teléfonos adicionales
              </h3>
              <p className="text-muted-foreground text-xs">
                Otros números de contacto (oficina, familiar, administración…).
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={phones.fields.length >= MAX_CONTACT_PHONES}
              onClick={() => phones.append({ label: '', phone: '' }, { shouldFocus: true })}
            >
              <Plus />
              Agregar
            </Button>
          </div>
          <datalist id={`${listId}-labels`}>
            {PHONE_LABEL_SUGGESTIONS.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <ul className="grid gap-3" aria-label="Teléfonos adicionales">
            <AnimatePresence initial={false}>
              {phones.fields.map((field, index) => {
                const rowErrors = errors.contactPhones?.[index]
                return (
                  <m.li
                    key={field.id}
                    layout
                    variants={listItem}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="grid gap-2 rounded-xl border bg-muted/30 p-3 sm:grid-cols-[10rem_1fr_auto] sm:items-start"
                  >
                    <FormField
                      label={<span className="sr-only sm:not-sr-only">Etiqueta</span>}
                      error={rowErrors?.label?.message}
                    >
                      <Input
                        list={`${listId}-labels`}
                        placeholder="Etiqueta"
                        aria-label={`Etiqueta del teléfono ${index + 1}`}
                        maxLength={40}
                        {...form.register(`contactPhones.${index}.label`)}
                      />
                    </FormField>
                    <Controller
                      control={form.control}
                      name={`contactPhones.${index}.phone`}
                      render={({ field: f }) => (
                        <FormField
                          label={<span className="sr-only sm:not-sr-only">Número</span>}
                          error={rowErrors?.phone?.message}
                        >
                          <PhoneInput
                            value={f.value ?? ''}
                            onChange={f.onChange}
                            onBlur={f.onBlur}
                            name={f.name}
                            aria-label={`Número del teléfono ${index + 1}`}
                          />
                        </FormField>
                      )}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="justify-self-end text-muted-foreground hover:text-destructive sm:mt-6"
                      aria-label={`Quitar teléfono ${index + 1}`}
                      onClick={() => phones.remove(index)}
                    >
                      <Trash2 />
                    </Button>
                  </m.li>
                )
              })}
            </AnimatePresence>
          </ul>
          {phones.fields.length === 0 && (
            <p className="rounded-xl border border-dashed px-3 py-4 text-center text-muted-foreground text-xs">
              Sin teléfonos adicionales.
            </p>
          )}
          {errors.contactPhones?.message && (
            <p role="alert" className="font-medium text-destructive text-xs">
              {errors.contactPhones.message}
            </p>
          )}
        </section>

        <Controller
          control={form.control}
          name="contactPreference"
          render={({ field }) => {
            const value: ContactPreference[] = field.value ?? []
            const toggle = (p: ContactPreference) =>
              field.onChange(value.includes(p) ? value.filter((x) => x !== p) : [...value, p])
            return (
              <fieldset className="grid gap-2">
                <legend className="mb-2 font-medium text-sm">Preferencia de contacto</legend>
                <div className="flex flex-wrap gap-2">
                  {CONTACT_PREFERENCE_ORDER.map((p) => {
                    const { icon: Icon, label } = CONTACT_PREFERENCE_META[p]
                    const active = value.includes(p)
                    return (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggle(p)}
                        className={cn(
                          'inline-flex h-9 items-center gap-2 rounded-full border px-3.5 font-medium text-sm outline-none',
                          'transition-[background-color,border-color,color,scale] duration-200 active:scale-[0.97]',
                          'focus-visible:ring-[3px] focus-visible:ring-ring/30',
                          active
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'bg-card text-muted-foreground hover:border-ring/40 hover:text-foreground',
                        )}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                        {label}
                      </button>
                    )
                  })}
                </div>
                {errors.contactPreference?.message && (
                  <p role="alert" className="font-medium text-destructive text-xs">
                    {errors.contactPreference.message}
                  </p>
                )}
              </fieldset>
            )
          }}
        />

        <Controller
          control={form.control}
          name="requiresVisitApproval"
          render={({ field }) => (
            <div className="flex items-start justify-between gap-4 rounded-xl border p-4">
              <div className="grid gap-1">
                <Label htmlFor={`${listId}-approval`}>Requiere aprobar las visitas</Label>
                <p className="text-muted-foreground text-xs">
                  Las citas en sus propiedades quedan pendientes hasta que el propietario las
                  apruebe.
                </p>
              </div>
              <Switch
                id={`${listId}-approval`}
                checked={field.value ?? false}
                onCheckedChange={field.onChange}
              />
            </div>
          )}
        />

        <FormField
          label="Notas de disponibilidad (opcional)"
          error={errors.availabilityNotes?.message}
        >
          <Textarea
            rows={3}
            maxLength={2000}
            placeholder="Ej.: prefiere visitas en la tarde, avisar con un día de anticipación."
            {...form.register('availabilityNotes')}
          />
        </FormField>
      </fieldset>
    </form>
  )
}
