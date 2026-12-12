import { Plus, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { type KeyboardEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { spring } from '@/motion/presets'

/**
 * Lista de etiquetas editable (tags, zonas, amenidades libres). Enter o coma agregan; las
 * fichas entran/salen con animación y se pueden quitar con su botón. Muestra contador de
 * caracteres y de elementos (L-3 de v1: el campo de etiquetas era confuso).
 */
export function ChipInput({
  value,
  onChange,
  placeholder = 'Escribe y presiona Enter',
  maxItems = 30,
  maxLength = 40,
  suggestions = [],
  id,
  disabled,
  className,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  label = 'etiqueta',
}: {
  value: string[]
  onChange: (value: string[]) => void
  placeholder?: string
  maxItems?: number
  maxLength?: number
  /** Opciones rápidas (se ocultan las ya agregadas). */
  suggestions?: readonly string[]
  id?: string
  disabled?: boolean
  className?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  /** Nombre del elemento para los textos accesibles ("Quitar zona Laureles"). */
  label?: string
}) {
  const [draft, setDraft] = useState('')
  const full = value.length >= maxItems

  const add = (raw: string) => {
    const v = raw.trim().slice(0, maxLength)
    if (!v || full) return
    if (value.some((x) => x.toLowerCase() === v.toLowerCase())) {
      setDraft('')
      return
    }
    onChange([...value, v])
    setDraft('')
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      add(draft)
    } else if (e.key === 'Backspace' && !draft && value.length > 0) {
      onChange(value.slice(0, -1))
    }
  }

  const pending = suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()))

  return (
    <div className={cn('grid gap-2', className)}>
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          disabled={disabled || full}
          maxLength={maxLength}
          onChange={(e) => setDraft(e.target.value.replace(',', ''))}
          onKeyDown={onKey}
          placeholder={full ? `Máximo ${maxItems}` : placeholder}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => add(draft)}
          disabled={disabled || !draft.trim() || full}
          aria-label={`Agregar ${label}`}
        >
          <Plus />
        </Button>
      </div>
      <div className="flex items-center justify-between text-muted-foreground text-xs tabular-nums">
        <span>
          {draft ? `${draft.length}/${maxLength} caracteres` : 'Enter o coma para agregar'}
        </span>
        <span>
          {value.length}/{maxItems}
        </span>
      </div>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${label}s agregadas`}>
          <AnimatePresence initial={false}>
            {value.map((v) => (
              <m.li
                key={v}
                layout
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.12 } }}
                transition={spring.layout}
                className="inline-flex items-center gap-1 rounded-full border bg-secondary py-0.5 pr-1 pl-2.5 font-medium text-secondary-foreground text-xs"
              >
                {v}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(value.filter((x) => x !== v))}
                  className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  aria-label={`Quitar ${label} ${v}`}
                >
                  <X className="size-3" />
                </button>
              </m.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
      {pending.length > 0 && !full && (
        <div className="flex flex-wrap gap-1.5">
          {pending.map((s) => (
            <button
              key={s}
              type="button"
              disabled={disabled}
              onClick={() => add(s)}
              className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-muted-foreground text-xs transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
            >
              <Plus className="size-3" aria-hidden="true" />
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
