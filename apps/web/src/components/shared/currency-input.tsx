import { type ChangeEvent, type ComponentProps, useLayoutEffect, useRef } from 'react'
import { inputClasses } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const groupFormatter = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 })

/** `450000000` → `450.000.000`. */
export function formatThousands(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return ''
  return groupFormatter.format(value)
}

/** `$ 450.000.000` → `450000000` (solo dígitos; COP sin decimales). */
export function parseThousands(text: string): number | null {
  const digits = text.replace(/\D/g, '')
  if (!digits) return null
  return Number(digits.slice(0, 15))
}

export interface CurrencyInputProps
  extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'defaultValue'> {
  value: number | null | undefined
  onChange: (value: number | null) => void
  /** Prefijo visual (por defecto `$`). */
  prefix?: string
  /** Sufijo visual (p. ej. `COP` o `/mes`). */
  suffix?: string
}

/**
 * Campo de dinero (P-3): inserta separadores de miles mientras se escribe
 * (`450000000` → `450.000.000`) conservando la posición del cursor. Emite número o `null`.
 */
export function CurrencyInput({
  value,
  onChange,
  prefix = '$',
  suffix = 'COP',
  className,
  ...props
}: CurrencyInputProps) {
  const ref = useRef<HTMLInputElement>(null)
  const caretDigits = useRef<number | null>(null)
  const display = formatThousands(value)

  // Restaura el cursor contando dígitos (los puntos insertados no lo desplazan).
  useLayoutEffect(() => {
    const el = ref.current
    const target = caretDigits.current
    if (!el || target === null || document.activeElement !== el) return
    let seen = 0
    let pos = 0
    while (pos < display.length && seen < target) {
      if (/\d/.test(display[pos] ?? '')) seen += 1
      pos += 1
    }
    el.setSelectionRange(pos, pos)
    caretDigits.current = null
  }, [display])

  const handle = (e: ChangeEvent<HTMLInputElement>) => {
    const el = e.target
    const caret = el.selectionStart ?? el.value.length
    caretDigits.current = el.value.slice(0, caret).replace(/\D/g, '').length
    onChange(parseThousands(el.value))
  }

  return (
    <div className="relative w-full min-w-0">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm">
        {prefix}
      </span>
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={display}
        onChange={handle}
        className={cn(inputClasses, 'pl-7 tabular-nums', suffix && 'pr-14', className)}
        {...props}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground text-xs">
          {suffix}
        </span>
      )}
    </div>
  )
}
