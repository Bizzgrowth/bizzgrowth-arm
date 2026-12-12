import { Check } from 'lucide-react'
import { useId } from 'react'
import { cn } from '@/lib/utils'
import { SMTP_PRESETS, type SmtpPreset } from '../integration-presets'

/*
 * Proveedor de correo: con uno conocido, el servidor y el puerto se llenan solos y el usuario
 * solo escribe su correo y su contraseña. «Otro» muestra los campos del servidor. Radios
 * nativos (flechas del teclado incluidas) con aspecto de tarjeta.
 */

export const OTHER_PRESET = 'otro'

export function SmtpPresetPicker({
  value,
  onChange,
}: {
  /** id del proveedor elegido, `otro` o null (aún sin elegir). */
  value: string | null
  onChange: (preset: SmtpPreset | null) => void
}) {
  const options = [
    ...SMTP_PRESETS.map((p) => ({ id: p.id, label: p.label, preset: p as SmtpPreset | null })),
    { id: OTHER_PRESET, label: 'Otro servidor', preset: null },
  ]
  const chosen = SMTP_PRESETS.find((p) => p.id === value)
  const name = useId()
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 font-medium text-sm leading-none">Proveedor de correo</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {options.map((o) => {
          const checked = value === o.id
          return (
            <label
              key={o.id}
              className={cn(
                'flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/40',
                checked
                  ? 'border-primary bg-primary/10 font-medium text-primary'
                  : 'bg-background hover:bg-accent',
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.id}
                checked={checked}
                onChange={() => onChange(o.preset)}
                className="sr-only"
              />
              <span className="min-w-0">{o.label}</span>
              {checked && <Check className="size-4 shrink-0" aria-hidden="true" />}
            </label>
          )
        })}
      </div>
      {chosen && (
        <p className="text-muted-foreground text-xs">
          Servidor <code className="font-mono">{chosen.host}</code>, puerto {chosen.port}.
          {chosen.hint && ` ${chosen.hint}`}
        </p>
      )}
    </fieldset>
  )
}
