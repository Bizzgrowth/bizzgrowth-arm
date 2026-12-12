import { zodResolver } from '@hookform/resolvers/zod'
import { normalizePhone, type Tenant, timeHHMMSchema } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { CopyButton } from '@/components/shared/copy-button'
import { EditableImage } from '@/components/shared/image-editor/editable-image'
import { PhoneField } from '@/components/shared/phone-field'
import { QueryErrorState } from '@/components/shared/query-error-state'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Button } from '@/components/ui/button'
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
import { TimeField } from '@/components/ui/time-field'
import { cn, initials } from '@/lib/utils'
import { SaveBar } from '../components/save-bar'
import { SettingsSection, TabSkeleton } from '../components/settings-section'
import { WhatsappMessageField } from '../components/whatsapp-message-field'
import { tenantQuery } from '../queries'
import { useDeleteLogo, useUpdateTenant, useUploadLogo } from '../use-tenant-mutations'

export const TIMEZONES = [
  { value: 'America/Bogota', label: 'Bogotá (GMT-5)' },
  { value: 'America/Lima', label: 'Lima (GMT-5)' },
  { value: 'America/Panama', label: 'Panamá (GMT-5)' },
  { value: 'America/Mexico_City', label: 'Ciudad de México (GMT-6)' },
  { value: 'America/Caracas', label: 'Caracas (GMT-4)' },
  { value: 'America/Santiago', label: 'Santiago de Chile' },
  { value: 'America/Argentina/Buenos_Aires', label: 'Buenos Aires (GMT-3)' },
  { value: 'America/New_York', label: 'Nueva York' },
  { value: 'Europe/Madrid', label: 'Madrid' },
] as const

const CURRENCIES = [
  { value: 'COP', label: 'Peso colombiano (COP)' },
  { value: 'USD', label: 'Dólar estadounidense (USD)' },
  { value: 'EUR', label: 'Euro (EUR)' },
  { value: 'MXN', label: 'Peso mexicano (MXN)' },
] as const

/** Lunes primero (0 = domingo). */
const DAYS = [
  { value: 1, short: 'Lun', long: 'Lunes' },
  { value: 2, short: 'Mar', long: 'Martes' },
  { value: 3, short: 'Mié', long: 'Miércoles' },
  { value: 4, short: 'Jue', long: 'Jueves' },
  { value: 5, short: 'Vie', long: 'Viernes' },
  { value: 6, short: 'Sáb', long: 'Sábado' },
  { value: 0, short: 'Dom', long: 'Domingo' },
] as const

const generalFormSchema = z
  .object({
    name: z.string().trim().min(2, 'Mínimo 2 caracteres').max(120, 'Máximo 120 caracteres'),
    timezone: z.string().min(1, 'Elige una zona horaria'),
    currency: z.string().length(3, 'Elige una moneda'),
    start: timeHHMMSchema,
    end: timeHHMMSchema,
    days: z.array(z.number().int().min(0).max(6)).min(1, 'Elige al menos un día'),
    catalogEnabled: z.boolean(),
    whatsappContact: z
      .string()
      .trim()
      .refine((v) => v === '' || normalizePhone(v) !== null, 'Número de teléfono inválido'),
    contactPhone: z
      .string()
      .trim()
      .refine((v) => v === '' || normalizePhone(v) !== null, 'Número de teléfono inválido'),
    headline: z.string().trim().max(160, 'Máximo 160 caracteres'),
    whatsappMessage: z.string().max(500, 'Máximo 500 caracteres'),
    city: z.string().trim().max(120, 'Máximo 120 caracteres'),
  })
  .refine((v) => v.end > v.start, {
    path: ['end'],
    message: 'La hora final debe ser posterior a la inicial',
  })
  // El contacto público es obligatorio; sin él la inmobiliaria no sale en el portal.
  .refine((v) => v.whatsappContact !== '' || v.contactPhone !== '', {
    path: ['whatsappContact'],
    message: 'Indica un WhatsApp o, si no tienes, un teléfono de contacto',
  })
type GeneralValues = z.infer<typeof generalFormSchema>

function toForm(t: Tenant): GeneralValues {
  return {
    name: t.name,
    timezone: t.settings.timezone,
    currency: t.settings.default_currency,
    start: t.settings.working_hours.start,
    end: t.settings.working_hours.end,
    days: [...t.settings.working_hours.days].sort(),
    catalogEnabled: t.publicSettings.catalog_enabled,
    whatsappContact: t.publicSettings.whatsapp_contact ?? '',
    contactPhone: t.publicSettings.contact_phone ?? '',
    headline: t.publicSettings.headline ?? '',
    whatsappMessage: t.publicSettings.whatsapp_message ?? '',
    city: t.publicSettings.city ?? '',
  }
}

export default function GeneralTab({ canManage }: SectionProps) {
  const query = useQuery(tenantQuery)
  if (query.isPending) return <TabSkeleton rows={5} />
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
  return <GeneralForm tenant={query.data} canManage={canManage} />
}

function GeneralForm({ tenant, canManage }: { tenant: Tenant; canManage: boolean }) {
  const update = useUpdateTenant({ successMessage: 'Configuración guardada' })
  const form = useForm<GeneralValues>({
    resolver: zodResolver(generalFormSchema),
    defaultValues: toForm(tenant),
    mode: 'onTouched',
  })
  const { errors, isDirty } = form.formState

  // Si otra pestaña/usuario cambia el tenant y no hay edición en curso, refleja el valor nuevo.
  useEffect(() => {
    if (!form.formState.isDirty) form.reset(toForm(tenant))
  }, [tenant, form])

  const onSubmit = form.handleSubmit(async (v) => {
    const updated = await update
      .mutateAsync({
        name: v.name,
        settings: {
          timezone: v.timezone,
          default_currency: v.currency,
          working_hours: { start: v.start, end: v.end, days: v.days },
        },
        publicSettings: {
          catalog_enabled: v.catalogEnabled,
          whatsapp_contact: v.whatsappContact ? normalizePhone(v.whatsappContact) : null,
          contact_phone: v.contactPhone ? normalizePhone(v.contactPhone) : null,
          headline: v.headline || null,
          whatsapp_message: v.whatsappMessage.trim() || null,
          city: v.city || null,
        },
      })
      .catch(() => null)
    if (updated) form.reset(toForm(updated))
  })

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      <fieldset disabled={!canManage} className="grid min-w-0 gap-6">
        <SettingsSection
          title="Tu inmobiliaria"
          description="Nombre, logo, zona horaria y moneda con que trabaja el equipo y el Empleado IA."
          readOnly={!canManage}
        >
          <div className="grid gap-6 md:grid-cols-[auto_1fr]">
            <LogoField tenant={tenant} canManage={canManage} />
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Nombre comercial"
                error={errors.name?.message}
                className="sm:col-span-2"
              >
                <Input autoComplete="organization" {...form.register('name')} />
              </FormField>
              <FormField label="Zona horaria" error={errors.timezone?.message}>
                <Controller
                  control={form.control}
                  name="timezone"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!canManage}
                    >
                      <SelectTrigger aria-label="Zona horaria">
                        <SelectValue placeholder="Elige una zona" />
                      </SelectTrigger>
                      <SelectContent>
                        {TIMEZONES.map((tz) => (
                          <SelectItem key={tz.value} value={tz.value}>
                            {tz.label}
                          </SelectItem>
                        ))}
                        {!TIMEZONES.some((tz) => tz.value === field.value) && (
                          <SelectItem value={field.value}>{field.value}</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
              <FormField label="Moneda" error={errors.currency?.message}>
                <Controller
                  control={form.control}
                  name="currency"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={!canManage}
                    >
                      <SelectTrigger aria-label="Moneda">
                        <SelectValue placeholder="Elige una moneda" />
                      </SelectTrigger>
                      <SelectContent>
                        {CURRENCIES.map((c) => (
                          <SelectItem key={c.value} value={c.value}>
                            {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          title="Horario de atención"
          description="El Empleado IA lo usa para decir cuándo responde una persona del equipo."
          readOnly={!canManage}
        >
          <div className="grid gap-5">
            <div className="grid max-w-md grid-cols-2 gap-4">
              <FormField label="Desde" error={errors.start?.message}>
                <Controller
                  control={form.control}
                  name="start"
                  render={({ field }) => (
                    <TimeField
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      name={field.name}
                    />
                  )}
                />
              </FormField>
              <FormField label="Hasta" error={errors.end?.message}>
                <Controller
                  control={form.control}
                  name="end"
                  render={({ field }) => (
                    <TimeField
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      name={field.name}
                    />
                  )}
                />
              </FormField>
            </div>
            <Controller
              control={form.control}
              name="days"
              render={({ field }) => (
                <fieldset className="grid gap-2">
                  <legend className="mb-2 font-medium text-sm">Días laborales</legend>
                  <div className="flex flex-wrap gap-2">
                    {DAYS.map((d) => {
                      const active = field.value.includes(d.value)
                      return (
                        <button
                          key={d.value}
                          type="button"
                          aria-pressed={active}
                          disabled={!canManage}
                          onClick={() =>
                            field.onChange(
                              active
                                ? field.value.filter((x) => x !== d.value)
                                : [...field.value, d.value].sort(),
                            )
                          }
                          className={cn(
                            'h-9 min-w-12 rounded-full border px-3 font-medium text-sm outline-none',
                            'transition-[background-color,border-color,color,scale] duration-200 ease-(--ease-spring) active:scale-95',
                            'focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:opacity-60',
                            active
                              ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                              : 'bg-card text-muted-foreground hover:border-ring/40 hover:text-foreground',
                          )}
                        >
                          {/* Abreviatura visible, nombre completo para lectores (WCAG 2.5.3). */}
                          <span aria-hidden="true">{d.short}</span>
                          <span className="sr-only">{d.long}</span>
                        </button>
                      )
                    })}
                  </div>
                  {errors.days?.message && (
                    <p role="alert" className="font-medium text-destructive text-xs">
                      {errors.days.message}
                    </p>
                  )}
                </fieldset>
              )}
            />
          </div>
        </SettingsSection>

        <SettingsSection
          title="Catálogo público"
          description="Tu vitrina de propiedades en internet, lista para compartir."
          readOnly={!canManage}
          actions={
            <div className="flex items-center gap-1.5">
              <CopyButton value={tenant.publicCatalogUrl} label="Copiar enlace del catálogo" />
              <Button variant="outline" size="sm" asChild>
                <a href={tenant.publicCatalogUrl} target="_blank" rel="noreferrer">
                  <ExternalLink />
                  Ver catálogo
                </a>
              </Button>
            </div>
          }
        >
          <div className="grid gap-5">
            <Controller
              control={form.control}
              name="catalogEnabled"
              render={({ field }) => (
                <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/30 p-4">
                  <div className="grid gap-1">
                    <Label htmlFor="catalog-enabled">Catálogo activo</Label>
                    <p className="text-muted-foreground text-xs">
                      Si lo desactivas, el enlace mostrará "Catálogo no disponible".
                    </p>
                  </div>
                  <Switch
                    id="catalog-enabled"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={!canManage}
                  />
                </div>
              )}
            />
            <p className="truncate rounded-lg bg-muted/50 px-3 py-2 font-mono text-muted-foreground text-xs">
              {tenant.publicCatalogUrl}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="WhatsApp de contacto"
                description="Obligatorio (o teléfono). Los visitantes te escriben a este número desde el portal."
                error={errors.whatsappContact?.message}
              >
                <Controller
                  control={form.control}
                  name="whatsappContact"
                  render={({ field }) => (
                    <PhoneField
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      disabled={!canManage}
                    />
                  )}
                />
              </FormField>
              <FormField
                label="Teléfono de llamadas"
                description="Si no tienes WhatsApp, te llamarán a este número."
                error={errors.contactPhone?.message}
              >
                <Controller
                  control={form.control}
                  name="contactPhone"
                  render={({ field }) => (
                    <PhoneField
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      disabled={!canManage}
                    />
                  )}
                />
              </FormField>
              <FormField label="Ciudad" error={errors.city?.message}>
                <Input placeholder="Medellín" {...form.register('city')} />
              </FormField>
              <FormField
                label="Titular"
                description="La frase principal de tu catálogo."
                error={errors.headline?.message}
                className="sm:col-span-2"
              >
                <Input
                  placeholder="Encuentra tu próximo hogar en el Valle de Aburrá"
                  {...form.register('headline')}
                />
              </FormField>
              <Controller
                control={form.control}
                name="whatsappMessage"
                render={({ field }) => (
                  <WhatsappMessageField
                    value={field.value}
                    onChange={field.onChange}
                    disabled={!canManage}
                    error={errors.whatsappMessage?.message}
                    slug={tenant.slug}
                  />
                )}
              />
            </div>
          </div>
        </SettingsSection>
      </fieldset>
      {canManage && (
        <SaveBar
          visible={isDirty}
          saving={update.isPending}
          onDiscard={() => form.reset(toForm(tenant))}
        />
      )}
    </form>
  )
}

function LogoField({ tenant, canManage }: { tenant: Tenant; canManage: boolean }) {
  const upload = useUploadLogo()
  const remove = useDeleteLogo()
  return (
    <div className="flex flex-row items-center gap-4 md:flex-col md:items-start">
      <EditableImage
        kind="logo"
        value={{ url: tenant.logoUrl, sourceUrl: tenant.logoSourceUrl, crop: tenant.logoCrop }}
        alt={`Logo de ${tenant.name}`}
        fallback={
          <span className="font-bold font-display text-2xl text-muted-foreground">
            {initials(tenant.name)}
          </span>
        }
        onUpload={(form) => upload.mutateAsync(form)}
        onRemove={() => remove.mutateAsync()}
        removing={remove.isPending}
        canEdit={canManage}
        className="size-24"
      />
      {canManage && (
        <p className="max-w-40 text-muted-foreground text-xs leading-snug">
          {tenant.logoUrl
            ? 'Haz clic en el logo para ajustarlo o cambiarlo.'
            : 'Haz clic o arrastra una imagen para subir tu logo.'}
        </p>
      )}
    </div>
  )
}
