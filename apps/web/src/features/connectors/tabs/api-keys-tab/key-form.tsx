import {
  type ApiKey,
  type ApiKeyCreated,
  type ApiKeyScope,
  PUBLIC_API_OPERATIONS,
  PUBLIC_API_RATE_LIMITS,
  publicApiCurl,
} from '@inmobiliaria/contracts'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Controller, type UseFormReturn } from 'react-hook-form'
import { z } from 'zod'
import { CopyButton } from '@/components/shared/copy-button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { apiKeysQuery } from '@/features/settings/queries'
import { API_KEY_SCOPE_LABELS } from '@/lib/labels'
import { cn } from '@/lib/utils'
import { apiBaseUrl } from '../../components/api-reference/base-url'

/*
 * Esquemas, opciones y campos compartidos de crear/editar API key, y el bloque del secreto.
 * Mínimo de datos: nombre + nivel de acceso (lectura / lectura y escritura); el límite por minuto
 * y el vencimiento tienen valores por defecto y van en «Más opciones».
 */

export const SCOPE_LABELS = API_KEY_SCOPE_LABELS
export const EXPIRY = { never: 'Nunca', '30': '30 días', '90': '90 días', '365': '1 año' } as const
export type Expiry = keyof typeof EXPIRY
export const EDIT_EXPIRY = { keep: 'Sin cambios', ...EXPIRY } as const
export type EditExpiry = keyof typeof EDIT_EXPIRY

export const key = apiKeysQuery.queryKey
export type List = { items: ApiKey[] }

export const expiryToIso = (e: Expiry) =>
  e === 'never' ? null : new Date(Date.now() + Number(e) * 864e5).toISOString()

/** Nivel de acceso del formulario ⇄ scopes del contrato (`write` y `*` incluyen lectura). */
export type Access = 'read' | 'write'
export const ACCESS_SCOPES: Record<Access, ApiKeyScope[]> = {
  read: ['read'],
  write: ['read', 'write'],
}
export const accessOf = (scopes: readonly ApiKeyScope[]): Access =>
  scopes.includes('write') || scopes.includes('*') ? 'write' : 'read'

const ACCESS_OPTIONS: { value: Access; title: string; hint: string }[] = [
  {
    value: 'write',
    title: 'Lectura y escritura',
    hint: 'Consulta, crea y actualiza propiedades, propietarios, leads, citas y escalaciones. Ideal para formularios web y CRM.',
  },
  {
    value: 'read',
    title: 'Solo lectura',
    hint: 'Solo consultas. Ideal para reportes o mostrar tus propiedades en otro sitio.',
  },
]

const baseFields = {
  name: z
    .string()
    .trim()
    .min(1, 'Escribe un nombre para la API key')
    .max(80, 'Máximo 80 caracteres'),
  access: z.enum(['read', 'write']),
  rateLimitPerMinute: z.coerce
    .number({ message: 'Escribe un número' })
    .int('Debe ser un número entero')
    .min(1, 'Mínimo 1')
    .max(PUBLIC_API_RATE_LIMITS.keyMax, `Máximo ${PUBLIC_API_RATE_LIMITS.keyMax}`),
}
export const createFormSchema = z.object({
  ...baseFields,
  expiry: z.enum(['never', '30', '90', '365']),
})
export type CreateInput = z.input<typeof createFormSchema>
export type CreateValues = z.output<typeof createFormSchema>

export const editFormSchema = z.object({
  ...baseFields,
  expiry: z.enum(['keep', 'never', '30', '90', '365']),
})
export type EditInput = z.input<typeof editFormSchema>
export type EditValues = z.output<typeof editFormSchema>

/** Campos comunes de crear/editar: nombre, acceso y (en «Más opciones») límite y vencimiento. */
export function KeyFields<T extends CreateInput | EditInput>({
  form,
  expiryOptions,
}: {
  form: UseFormReturn<T>
  expiryOptions: Record<string, string>
}) {
  // Los dos formularios comparten forma; se tipa el control sobre el de creación.
  const f = form as unknown as UseFormReturn<CreateInput>
  const { errors } = f.formState
  const [more, setMore] = useState(false)
  const limit = f.watch('rateLimitPerMinute')
  const expiry = f.watch('expiry')
  const showMore = more || Boolean(errors.rateLimitPerMinute)
  return (
    <>
      <FormField label="Nombre" error={errors.name?.message}>
        <Input placeholder="Formulario del sitio web" {...f.register('name')} />
      </FormField>
      <Controller
        control={f.control}
        name="access"
        render={({ field }) => (
          <fieldset className="grid gap-2">
            <legend className="mb-2 font-medium text-sm">Acceso</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ACCESS_OPTIONS.map((o) => {
                const checked = field.value === o.value
                return (
                  <label
                    key={o.value}
                    className={cn(
                      'grid cursor-pointer content-start gap-1 rounded-xl border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/40',
                      checked ? 'border-primary bg-primary/8' : 'hover:bg-accent/60',
                    )}
                  >
                    <input
                      type="radio"
                      name="api-key-access"
                      value={o.value}
                      checked={checked}
                      onChange={() => field.onChange(o.value)}
                      aria-describedby={`api-key-access-${o.value}`}
                      className="sr-only"
                    />
                    <span className={cn('font-medium text-sm', checked && 'text-primary')}>
                      {o.title}
                    </span>
                    <span
                      id={`api-key-access-${o.value}`}
                      className="text-muted-foreground text-xs leading-relaxed"
                    >
                      {o.hint}
                    </span>
                  </label>
                )
              })}
            </div>
            <p className="text-muted-foreground text-xs">
              Ninguna clave administra usuarios, facturación ni configuración.
            </p>
          </fieldset>
        )}
      />
      <div className="grid gap-3 rounded-xl border">
        <button
          type="button"
          aria-expanded={showMore}
          onClick={() => setMore((o) => !o)}
          className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span className="grid gap-0.5">
            <span className="font-medium">Más opciones</span>
            <span className="text-muted-foreground text-xs">
              {String(limit)} peticiones por minuto · vence:{' '}
              {expiryOptions[String(expiry)]?.toLowerCase()}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn('size-4 shrink-0 transition-transform', showMore && 'rotate-180')}
          />
        </button>
        {showMore && (
          <div className="grid gap-4 px-3 pb-3 sm:grid-cols-2">
            <FormField label="Peticiones por minuto" error={errors.rateLimitPerMinute?.message}>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={PUBLIC_API_RATE_LIMITS.keyMax}
                {...f.register('rateLimitPerMinute')}
              />
            </FormField>
            <FormField label="Vence">
              <Controller
                control={f.control}
                name="expiry"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={(v) => field.onChange(v)}>
                    <SelectTrigger aria-label="Vencimiento">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(expiryOptions).map(([v, label]) => (
                        <SelectItem key={v} value={v}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <p className="text-muted-foreground text-xs sm:col-span-2">
              Además, la API atiende hasta {PUBLIC_API_RATE_LIMITS.ipPerMinute} peticiones por
              minuto desde una misma IP y {PUBLIC_API_RATE_LIMITS.tenantPerMinute} por inmobiliaria
              en total.
            </p>
          </div>
        )}
      </div>
    </>
  )
}

const whoami = PUBLIC_API_OPERATIONS.find((o) => o.id === 'whoami')

/** Bloque que muestra el secreto UNA vez, con copiar, aviso y un comando para probarla ya. */
export function SecretReveal({ created }: { created: ApiKeyCreated }) {
  const test = whoami ? publicApiCurl(whoami, apiBaseUrl(), created.key) : null
  return (
    <>
      <div className="grid gap-2 rounded-2xl border-2 border-gold/60 bg-gold/10 p-4">
        <span className="font-medium text-xs uppercase tracking-wide">Tu clave</span>
        <div className="flex items-start gap-2">
          <code
            data-testid="api-key-secret"
            className="min-w-0 flex-1 break-all font-mono text-sm leading-relaxed"
          >
            {created.key}
          </code>
          <CopyButton value={created.key} label="Copiar API key" />
        </div>
      </div>
      <InlineNotice tone="warning" icon={<AlertTriangle />} title="Cópiala ahora">
        Por seguridad no podrás volver a verla. Si la pierdes, rótala o revócala y crea otra.
      </InlineNotice>
      {test && (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
              Pruébala ahora
            </p>
            <CopyButton value={test} label="Copiar comando de prueba" size="icon-sm" />
          </div>
          <pre className="max-w-full overflow-x-auto rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed">
            {test.replace(created.key, `${created.key.slice(0, 12)}…`)}
          </pre>
          <p className="text-muted-foreground text-xs">
            Debe responder <code className="font-mono">{'"success": true'}</code> con el nombre de
            tu inmobiliaria.
          </p>
        </div>
      )}
    </>
  )
}
