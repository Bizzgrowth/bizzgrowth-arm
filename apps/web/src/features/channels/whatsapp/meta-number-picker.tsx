import type { MetaDiscoveredNumber, WhatsappProvider } from '@inmobiliaria/contracts'
import { AlertTriangle, BadgeCheck, Ban, GitMerge, Plus } from 'lucide-react'
import { useId } from 'react'
import { formatPhone } from '@/components/shared/formatters'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InlineNotice } from '@/features/settings/components/settings-section'
import { cn } from '@/lib/utils'
import { PLAN_LIMIT_TITLE, planLimitText, QUALITY_LABEL, ROUTE_LABEL } from './copy'

/* Paso 2 de "pega el token": los números que ve el token, con lo que pasará al conectar cada uno. */

const AVAILABILITY = {
  new: { label: 'Bandeja nueva', icon: Plus, variant: 'soft' },
  joins: { label: 'Se une a una bandeja', icon: GitMerge, variant: 'gold' },
  connected: { label: 'Ya conectado', icon: BadgeCheck, variant: 'success' },
  unavailable: { label: 'No disponible', icon: Ban, variant: 'secondary' },
} as const

function explain(n: MetaDiscoveredNumber, names: Record<string, string>) {
  switch (n.availability) {
    case 'new':
      return 'Se crea una bandeja nueva para este número.'
    case 'joins': {
      const via = n.activeProvider ? ROUTE_LABEL[n.activeProvider] : null
      const name = n.numberId ? names[n.numberId] : null
      return `Ya lo tienes${name ? ` en «${name}»` : ''}${via ? ` por ${via}` : ''}: la API de Meta se suma a esa misma bandeja, sin duplicar conversaciones ni clientes.`
    }
    case 'connected':
      return 'Este número ya está conectado por la API de Meta en tu cuenta.'
    default:
      return 'Este número ya está conectado en otra cuenta.'
  }
}

/** Se puede conectar: se une a una bandeja propia o es nuevo y aún hay cupo. */
export const isSelectable = (n: MetaDiscoveredNumber, freeSlot: boolean) =>
  n.availability === 'joins' || (n.availability === 'new' && freeSlot)

export interface PickState {
  phoneNumberId: string | null
  pin: string
  name: string
  makeActive: boolean
}

export function MetaNumberPicker({
  numbers,
  numberNames,
  freeSlot,
  numbersLimit,
  value,
  onChange,
  pinError,
}: {
  numbers: MetaDiscoveredNumber[]
  /** Nombre de cada bandeja existente (para "se une a «Ventas»"). */
  numberNames: Record<string, string>
  freeSlot: boolean
  numbersLimit: number
  value: PickState
  onChange: (v: PickState) => void
  pinError?: string
}) {
  const group = useId()
  const makeActiveId = useId()
  const found = numbers.find((n) => n.phoneNumberId === value.phoneNumberId)
  const selected = found && isSelectable(found, freeSlot) ? found : null

  if (numbers.length === 0) {
    return (
      <InlineNotice tone="warning" icon={<AlertTriangle />} title="El token no ve ningún número">
        Revisa que el usuario del sistema tenga acceso a la cuenta de WhatsApp Business y a sus
        números (permisos whatsapp_business_management y whatsapp_business_messaging).
      </InlineNotice>
    )
  }

  return (
    <div className="grid gap-4">
      <div role="radiogroup" aria-label="Números de la cuenta de Meta" className="grid gap-2.5">
        {numbers.map((n) => {
          const meta = AVAILABILITY[n.availability]
          const blocked = !isSelectable(n, freeSlot)
          const checked = value.phoneNumberId === n.phoneNumberId
          const quality = n.qualityRating ? QUALITY_LABEL[n.qualityRating] : null
          return (
            <label
              key={n.phoneNumberId}
              htmlFor={`${group}-${n.phoneNumberId}`}
              className={cn(
                'flex min-w-0 cursor-pointer gap-3 rounded-xl border p-3.5 transition-colors',
                checked
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/25'
                  : 'hover:bg-muted/40',
                blocked && 'cursor-not-allowed opacity-60 hover:bg-transparent',
              )}
            >
              <input
                type="radio"
                id={`${group}-${n.phoneNumberId}`}
                name={group}
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={checked}
                disabled={blocked}
                onChange={() => onChange({ ...value, phoneNumberId: n.phoneNumberId })}
              />
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-sm tabular-nums">
                    {n.phoneE164 ? formatPhone(n.phoneE164) : `ID ${n.phoneNumberId}`}
                  </span>
                  <Badge variant={meta.variant}>
                    <meta.icon />
                    {meta.label}
                  </Badge>
                  {quality && <Badge variant={quality.tone}>{quality.label}</Badge>}
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {[n.verifiedName, n.wabaName].filter(Boolean).join(' · ') ||
                    'Sin nombre verificado'}
                </span>
                <span className="text-muted-foreground text-xs">{explain(n, numberNames)}</span>
              </span>
            </label>
          )
        })}
      </div>

      {!freeSlot && numbers.some((n) => n.availability === 'new') && (
        <InlineNotice tone="warning" icon={<AlertTriangle />} title={PLAN_LIMIT_TITLE}>
          {planLimitText(numbersLimit)}
        </InlineNotice>
      )}

      {selected?.availability === 'new' && (
        <FormField label="Nombre de la bandeja" description="Opcional. Ej.: Ventas, Arriendos.">
          <Input
            value={value.name}
            maxLength={80}
            placeholder={selected.verifiedName ?? 'WhatsApp'}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </FormField>
      )}

      {selected?.needsRegistration && (
        <FormField
          label="PIN de verificación en dos pasos"
          description="Meta lo pide para activar el número en la API (6 dígitos). No se guarda."
          error={pinError}
        >
          <Input
            value={value.pin}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            onChange={(e) => onChange({ ...value, pin: e.target.value.replace(/\D/g, '') })}
          />
        </FormField>
      )}

      {selected?.availability === 'joins' && selected.activeProvider && (
        <JoinChoice
          id={makeActiveId}
          active={selected.activeProvider}
          checked={value.makeActive}
          onChange={(makeActive) => onChange({ ...value, makeActive })}
        />
      )}
    </div>
  )
}

function JoinChoice({
  id,
  active,
  checked,
  onChange,
}: {
  id: string
  active: WhatsappProvider
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="grid gap-2 rounded-xl border border-gold/40 bg-gold/8 p-3.5">
      <p className="font-medium text-sm">¿Qué vía usar para enviar?</p>
      <p className="text-muted-foreground text-xs">
        Hoy los mensajes salen por {ROUTE_LABEL[active]}. Si no eliges ahora, sigue así y la API de
        Meta queda en espera (recibe, no envía); puedes cambiarlo después en la tarjeta.
      </p>
      <div className="flex items-start gap-2.5 pt-1">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          className="mt-0.5"
        />
        <Label htmlFor={id} className="font-normal leading-snug">
          Enviar por la API de Meta desde ya
        </Label>
      </div>
    </div>
  )
}
