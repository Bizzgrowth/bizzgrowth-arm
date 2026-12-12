import { AMENITY_LABELS } from '@inmobiliaria/contracts'
import { Check } from 'lucide-react'
import { ChipInput } from '@/components/shared/chip-input'
import { cn } from '@/lib/utils'

const KNOWN = Object.keys(AMENITY_LABELS)

/** Amenidades: fichas conmutables para las conocidas + campo libre para otras. */
export function AmenitiesPicker({
  value,
  onChange,
  disabled,
}: {
  value: string[]
  onChange: (value: string[]) => void
  disabled?: boolean
}) {
  const custom = value.filter((a) => !KNOWN.includes(a))
  const toggle = (key: string) =>
    onChange(value.includes(key) ? value.filter((a) => a !== key) : [...value, key])

  return (
    <div className="grid gap-4">
      <ul className="flex flex-wrap gap-2" aria-label="Amenidades frecuentes">
        {KNOWN.map((key) => {
          const on = value.includes(key)
          return (
            <li key={key}>
              <button
                type="button"
                aria-pressed={on}
                disabled={disabled}
                onClick={() => toggle(key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium text-sm transition-[background-color,border-color,color,scale] duration-200 ease-(--ease-spring) active:scale-95',
                  'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
                  on
                    ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                    : 'bg-card text-muted-foreground hover:border-ring/40 hover:text-foreground',
                )}
              >
                <Check
                  className={cn(
                    'size-3.5 transition-[opacity,scale] duration-200',
                    on ? 'scale-100 opacity-100' : 'w-0 scale-50 opacity-0',
                  )}
                  aria-hidden="true"
                />
                {AMENITY_LABELS[key]}
              </button>
            </li>
          )
        })}
      </ul>
      <ChipInput
        value={custom}
        onChange={(next) => onChange([...value.filter((a) => KNOWN.includes(a)), ...next])}
        placeholder="Otra amenidad (p. ej. Chimenea)"
        maxItems={60 - value.length + custom.length}
        maxLength={60}
        label="amenidad"
        disabled={disabled}
      />
    </div>
  )
}
