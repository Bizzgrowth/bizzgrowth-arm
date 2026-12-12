import { Clock } from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useFieldControlProps } from './form-field'
import { inputClasses } from './input'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

/*
 * Selector de hora propio (nada de `<input type="time">` del navegador). Valor `HH:mm` (24 h);
 * se muestra en formato de 12 h como se usa en Colombia ("8:30 a. m.").
 */

const toMinutes = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t)
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN
}
const fromMinutes = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`

/** "13:30" → "1:30 p. m.". */
export function formatTime12(t: string): string {
  const n = toMinutes(t)
  if (Number.isNaN(n)) return t
  const h = Math.floor(n / 60)
  const mm = String(n % 60).padStart(2, '0')
  const suffix = h < 12 ? 'a. m.' : 'p. m.'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${mm} ${suffix}`
}

/** Campo de hora: lista de horas (paso configurable) en un popover, con teclado ↑ ↓. */
export function TimeField({
  value,
  onChange,
  onBlur,
  step = 15,
  min = '00:00',
  max = '23:59',
  placeholder = 'Elegir hora',
  disabled,
  className,
  id,
  name,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: {
  value?: string
  onChange: (value: string) => void
  onBlur?: () => void
  /** Minutos entre opciones. */
  step?: number
  min?: string
  max?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
  name?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  // Dentro de un FormField (aunque haya un Controller en medio) la etiqueta lo nombra.
  const link = useFieldControlProps({
    id,
    'aria-invalid': ariaInvalid,
    'aria-describedby': ariaDescribedBy,
  })
  const [open, setOpen] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const options = useMemo(() => {
    const out: string[] = []
    const lo = toMinutes(min)
    const hi = toMinutes(max)
    for (let n = lo; n <= hi; n += step) out.push(fromMinutes(n))
    // Un valor guardado fuera del paso también se puede ver/conservar.
    if (value && !out.includes(value) && !Number.isNaN(toMinutes(value))) {
      out.push(value)
      out.sort()
    }
    return out
  }, [min, max, step, value])

  // Al abrir: la hora elegida (o la más cercana a "ahora") queda centrada y enfocada.
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      const list = listRef.current
      if (!list) return
      const now = new Date()
      const target =
        value ??
        options.find((o) => toMinutes(o) >= now.getHours() * 60 + now.getMinutes()) ??
        options[0]
      const el = list.querySelector<HTMLButtonElement>(`[data-time="${target}"]`)
      if (el) {
        list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2
        el.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(id)
  }, [open, value, options])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      items[Math.min(items.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    next?.focus()
    next?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) onBlur?.()
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          {...link}
          name={name}
          disabled={disabled}
          aria-label={
            ariaLabel ? `${ariaLabel}${value ? `: ${formatTime12(value)}` : ''}` : undefined
          }
          data-slot="time-field"
          className={cn(
            inputClasses,
            'items-center gap-2 text-left tabular-nums data-[state=open]:border-ring data-[state=open]:ring-[3px] data-[state=open]:ring-ring/20',
            className,
          )}
        >
          <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className={cn('truncate', !value && 'text-muted-foreground')}>
            {value ? formatTime12(value) : placeholder}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-40 p-1">
        {/* biome-ignore lint/a11y/useSemanticElements: lista de horas con navegación ↑ ↓ */}
        <div
          ref={listRef}
          role="group"
          aria-label={ariaLabel ?? 'Horas'}
          onKeyDown={onKeyDown}
          className="relative max-h-64 overflow-y-auto overscroll-contain"
        >
          {options.map((o) => {
            const selected = o === value
            return (
              <button
                key={o}
                type="button"
                aria-pressed={selected}
                data-time={o}
                onClick={() => {
                  onChange(o)
                  setOpen(false)
                  onBlur?.()
                }}
                className={cn(
                  'flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-sm tabular-nums outline-none transition-colors',
                  'hover:bg-accent focus-visible:bg-accent',
                  selected &&
                    'bg-primary font-medium text-primary-foreground hover:bg-primary/90 focus-visible:bg-primary/90',
                )}
              >
                {formatTime12(o)}
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
