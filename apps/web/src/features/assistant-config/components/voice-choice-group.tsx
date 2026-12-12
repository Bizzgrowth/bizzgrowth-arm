import { useId } from 'react'
import { cn } from '@/lib/utils'

/** Grupo de opciones excluyentes (radio nativo) con una explicación breve por opción. */
export function VoiceChoiceGroup<T extends string>({
  legend,
  value,
  onChange,
  options,
  disabled,
}: {
  legend: string
  value: T
  onChange: (value: T) => void
  options: readonly { value: T; label: string; hint?: string }[]
  disabled?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="mb-1 font-medium text-sm">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => {
          const on = o.value === value
          return (
            <label
              key={o.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 transition-colors hover:bg-accent/40',
                'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40',
                on && 'border-primary/50 bg-primary/5',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={on}
                onChange={() => onChange(o.value)}
                className="mt-1 size-4 accent-[var(--primary)]"
              />
              <span className="grid gap-0.5">
                <span className="font-medium text-sm">{o.label}</span>
                {o.hint && <span className="text-muted-foreground text-xs">{o.hint}</span>}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
