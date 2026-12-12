import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { inputClasses } from './input'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

/*
 * Selector de fecha propio (nada de `<input type="date">` con el estilo del navegador).
 * Valores en texto `YYYY-MM-DD` (fecha local, sin zona horaria), igual que el input nativo.
 */

const pad = (n: number) => String(n).padStart(2, '0')
export const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseYmd = (s: string | undefined | null): Date | null => {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const addMonths = (d: Date, n: number) => {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last))
}

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const monthFmt = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' })
const longFmt = new Intl.DateTimeFormat('es-CO', { dateStyle: 'full' })
const shortFmt = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

/** Fecha legible corta: "7 nov 2026". */
export const formatYmd = (s: string) => {
  const d = parseYmd(s)
  return d ? shortFmt.format(d).replace('.', '') : ''
}

/** Calendario mensual accesible (flechas, Re Pág/Av Pág, Inicio/Fin, Enter). */
export function Calendar({
  value,
  onSelect,
  min,
  max,
  autoFocus = false,
}: {
  value?: string
  onSelect: (ymd: string) => void
  min?: string
  max?: string
  autoFocus?: boolean
}) {
  const selected = parseYmd(value)
  const today = new Date()
  const [focused, setFocused] = useState<Date>(selected ?? today)
  const gridRef = useRef<HTMLDivElement>(null)
  const minD = parseYmd(min)
  const maxD = parseYmd(max)
  const disabled = (d: Date) => (minD && d < minD) || (maxD && d > maxD) || false

  const days = useMemo(() => {
    const first = new Date(focused.getFullYear(), focused.getMonth(), 1)
    const offset = (first.getDay() + 6) % 7 // lunes = 0
    const start = addDays(first, -offset)
    return Array.from({ length: 42 }, (_, i) => addDays(start, i))
  }, [focused])

  // Mueve el foco del teclado al día enfocado.
  useEffect(() => {
    if (!autoFocus && !gridRef.current?.contains(document.activeElement)) return
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${toYmd(focused)}"]`)?.focus()
  }, [focused, autoFocus])

  const onKeyDown = (e: KeyboardEvent) => {
    const dow = (focused.getDay() + 6) % 7
    let next: Date | null = null
    switch (e.key) {
      case 'ArrowLeft':
        next = addDays(focused, -1)
        break
      case 'ArrowRight':
        next = addDays(focused, 1)
        break
      case 'ArrowUp':
        next = addDays(focused, -7)
        break
      case 'ArrowDown':
        next = addDays(focused, 7)
        break
      case 'PageUp':
        next = addMonths(focused, -1)
        break
      case 'PageDown':
        next = addMonths(focused, 1)
        break
      case 'Home':
        next = addDays(focused, -dow)
        break
      case 'End':
        next = addDays(focused, 6 - dow)
        break
    }
    if (next) {
      e.preventDefault()
      setFocused(next)
    }
  }

  return (
    <div className="grid gap-2" data-slot="calendar">
      <div className="flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => setFocused(addMonths(focused, -1))}
          className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35"
          aria-label="Mes anterior"
        >
          <ChevronLeft className="size-4" />
        </button>
        <p className="font-semibold text-sm capitalize" aria-live="polite">
          {monthFmt.format(focused)}
        </p>
        <button
          type="button"
          onClick={() => setFocused(addMonths(focused, 1))}
          className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35"
          aria-label="Mes siguiente"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: rejilla de días con navegación por flechas */}
      <div
        ref={gridRef}
        role="group"
        aria-label={monthFmt.format(focused)}
        onKeyDown={onKeyDown}
        className="grid grid-cols-7 gap-0.5"
      >
        {WEEKDAYS.map((w) => (
          <span
            key={w}
            aria-hidden="true"
            className="grid h-7 place-items-center font-medium text-[0.6875rem] text-muted-foreground"
          >
            {w}
          </span>
        ))}
        {days.map((d) => {
          const ymd = toYmd(d)
          const outside = d.getMonth() !== focused.getMonth()
          const isSel = value === ymd
          const isToday = toYmd(today) === ymd
          const isFocus = toYmd(focused) === ymd
          const off = disabled(d)
          return (
            <button
              key={ymd}
              type="button"
              data-day={ymd}
              tabIndex={isFocus ? 0 : -1}
              disabled={off}
              aria-pressed={isSel}
              aria-label={longFmt.format(d)}
              onClick={() => onSelect(ymd)}
              onFocus={() => !isFocus && setFocused(d)}
              className={cn(
                'relative grid size-9 place-items-center rounded-lg text-sm tabular-nums outline-none transition-[background-color,color,scale] duration-150',
                'hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 active:scale-95',
                outside && 'text-muted-foreground/45',
                isToday && !isSel && 'font-semibold text-primary',
                isSel && 'bg-primary font-semibold text-primary-foreground hover:bg-primary/90',
                off && 'pointer-events-none opacity-30',
              )}
            >
              {d.getDate()}
              {isToday && !isSel && (
                <span className="absolute bottom-1 size-1 rounded-full bg-primary" />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Campo de fecha: botón con el aspecto de nuestros inputs que abre un calendario en un popover.
 * Acepta `id`/`aria-*` (lo inyecta `FormField`).
 */
export function DateField({
  value,
  onChange,
  min,
  max,
  placeholder = 'Elegir fecha',
  clearable = true,
  disabled,
  className,
  id,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: {
  value?: string
  onChange: (value: string | undefined) => void
  min?: string
  max?: string
  placeholder?: string
  clearable?: boolean
  disabled?: boolean
  className?: string
  id?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  const [open, setOpen] = useState(false)
  const label = value ? formatYmd(value) : ''
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('relative', className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            aria-label={ariaLabel ? `${ariaLabel}${label ? `: ${label}` : ''}` : undefined}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
            data-slot="date-field"
            className={cn(
              inputClasses,
              'items-center gap-2 text-left data-[state=open]:border-ring data-[state=open]:ring-[3px] data-[state=open]:ring-ring/20',
              clearable && value && 'pr-8',
            )}
          >
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className={cn('truncate', !value && 'text-muted-foreground')}>
              {label || placeholder}
            </span>
          </button>
        </PopoverTrigger>
        {clearable && value && !disabled && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            className="absolute inset-y-0 right-1.5 my-auto grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            aria-label="Borrar fecha"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent align="start" className="w-auto p-3">
        <Calendar
          value={value}
          min={min}
          max={max}
          autoFocus
          onSelect={(d) => {
            onChange(d)
            setOpen(false)
          }}
        />
        <div className="mt-2 flex items-center justify-between border-t pt-2">
          <button
            type="button"
            className="rounded-md px-2 py-1 font-medium text-primary text-xs transition-colors hover:bg-primary/10"
            onClick={() => {
              onChange(toYmd(new Date()))
              setOpen(false)
            }}
          >
            Hoy
          </button>
          {clearable && value && (
            <button
              type="button"
              className="rounded-md px-2 py-1 text-muted-foreground text-xs transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => {
                onChange(undefined)
                setOpen(false)
              }}
            >
              Borrar
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
