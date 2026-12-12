import { AI_ALERT_TARGET_KIND_LABELS, type AiAlertTarget } from '@inmobiliaria/contracts'
import { Mail, MessageCircle, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

/* Piezas comunes del formulario de avisos al equipo. */

/** Fila con interruptor: título, ayuda y el switch a la derecha. */
export function SwitchRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string
  label: string
  hint?: ReactNode
  checked: boolean
  disabled: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid min-w-0 gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <span className="text-pretty text-muted-foreground text-xs">{hint}</span>}
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

const DAY_SHORT = ['D', 'L', 'M', 'M', 'J', 'V', 'S'] as const
const DAY_NAME = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const
/** Lunes primero (como se lee la semana en Colombia). */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

/** Días de la semana como botones que se encienden y apagan. */
export function DayPicker({
  value,
  disabled,
  onChange,
}: {
  value: number[]
  disabled: boolean
  onChange: (days: number[]) => void
}) {
  const toggle = (d: number) =>
    onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort())
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 font-medium text-sm">Días</legend>
      <div className="flex flex-wrap gap-1 sm:gap-1.5">
        {WEEK_ORDER.map((d) => {
          const on = value.includes(d)
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={DAY_NAME[d]}
              title={DAY_NAME[d]}
              disabled={disabled}
              onClick={() => toggle(d)}
              className={cn(
                'size-8 rounded-full border font-medium text-sm sm:size-9 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-background text-muted-foreground hover:bg-muted',
              )}
            >
              {DAY_SHORT[d]}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

const ICON = { email: Mail, whatsapp: MessageCircle, group: Users } as const

/** Destinos del equipo ya registrados (Configuración › Notificaciones) para elegir con casillas. */
export function TargetPicker({
  idPrefix,
  legend,
  hint,
  targets,
  value,
  disabled,
  onChange,
}: {
  idPrefix: string
  legend: string
  hint?: string
  targets: AiAlertTarget[]
  value: string[]
  disabled: boolean
  onChange: (ids: string[]) => void
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 font-medium text-sm">{legend}</legend>
      {hint && <p className="-mt-1 text-pretty text-muted-foreground text-xs">{hint}</p>}
      {targets.length === 0 ? (
        <p className="rounded-xl border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
          Aún no hay destinos: agrégalos arriba, en «Avisos al equipo».
        </p>
      ) : (
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {targets.map((t) => {
            const Icon = ICON[t.kind as keyof typeof ICON] ?? Users
            const id = `${idPrefix}-${t.id}`
            const on = value.includes(t.id)
            return (
              <li key={t.id}>
                <label
                  htmlFor={id}
                  className={cn(
                    'flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors',
                    on ? 'border-primary/50 bg-primary/5' : 'hover:bg-muted/60',
                    disabled && 'cursor-not-allowed opacity-60',
                  )}
                >
                  <Checkbox
                    id={id}
                    checked={on}
                    disabled={disabled}
                    onCheckedChange={(v) =>
                      onChange(v ? [...value, t.id] : value.filter((x) => x !== t.id))
                    }
                  />
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="grid min-w-0">
                    <span className="truncate font-medium text-sm">
                      {t.label ?? AI_ALERT_TARGET_KIND_LABELS[t.kind]}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      {AI_ALERT_TARGET_KIND_LABELS[t.kind]}
                      {!t.enabled && ' · apagado'}
                    </span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
    </fieldset>
  )
}

/** Mensaje como se verá en WhatsApp (negritas con *asteriscos*). */
export function WhatsAppBubble({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*)/g)
  return (
    <div className="max-w-full overflow-hidden rounded-2xl rounded-tl-sm border bg-success/8 px-3.5 py-2.5 text-sm leading-relaxed shadow-xs">
      <p className="whitespace-pre-wrap break-words">
        {parts.map((p, i) =>
          p.startsWith('*') && p.endsWith('*') && p.length > 2 ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: fragmentos estáticos de un texto
            <strong key={i}>{p.slice(1, -1)}</strong>
          ) : (
            p
          ),
        )}
      </p>
    </div>
  )
}
