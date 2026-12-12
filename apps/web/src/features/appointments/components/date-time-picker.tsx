import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { type KeyboardEvent, useMemo, useState } from 'react'
import { ResponsiveDialog, useIsMobile } from '@/components/shared/responsive-dialog'
import { Button } from '@/components/ui/button'
import { useFormFieldControl } from '@/components/ui/form-field'
import { cn } from '@/lib/utils'
import {
  addDays,
  addMonths,
  dayOfWeek,
  formatLongDay,
  formatMonthYear,
  monthGridDays,
  sameMonth,
  startOfMonth,
  TIME_SLOTS,
  timeToMinutes,
  todayYmd,
  zonedParts,
} from '../datetime'

export interface AvailabilityWindow {
  dayOfWeek: number
  start: string
  end: string
}

/** ¿La franja [time, time+duración) cae dentro de la disponibilidad del propietario? */
export function isWithinAvailability(
  windows: readonly AvailabilityWindow[],
  date: string,
  time: string,
  durationMinutes: number,
): boolean {
  const dow = dayOfWeek(date)
  const start = timeToMinutes(time)
  const end = start + durationMinutes
  return windows.some(
    (w) => w.dayOfWeek === dow && timeToMinutes(w.start) <= start && end <= timeToMinutes(w.end),
  )
}

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']

export interface DateTimeValue {
  date: string
  time: string
}

/**
 * Selector de fecha y hora de la visita. En escritorio va en línea (mini calendario + horas);
 * en móvil se abre en un Drawer inferior (bug A-2 de v1). Las fechas pasadas se deshabilitan y,
 * si el propietario exige aprobación, se resaltan sus días y horas disponibles.
 */
export function DateTimePicker({
  value,
  onChange,
  windows,
  durationMinutes,
  id,
  'aria-invalid': invalid,
  'aria-describedby': describedBy,
}: {
  value: DateTimeValue
  onChange: (value: DateTimeValue) => void
  windows?: readonly AvailabilityWindow[]
  durationMinutes: number
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const field = useFormFieldControl()

  if (!mobile) {
    // En escritorio el selector es un grupo de botones (no un control): lo nombra la etiqueta del
    // campo por `aria-labelledby`, porque un `<label for>` hacia un `div` no nombra nada.
    return (
      <fieldset
        id={id}
        aria-labelledby={field?.labelId}
        aria-describedby={describedBy}
        className="grid gap-4 min-w-0 rounded-2xl border bg-card p-3 sm:grid-cols-[17rem_1fr]"
      >
        <Picker
          value={value}
          onChange={onChange}
          windows={windows}
          durationMinutes={durationMinutes}
        />
      </fieldset>
    )
  }

  return (
    <>
      <Button
        id={id}
        type="button"
        variant="outline"
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onClick={() => setOpen(true)}
        className={cn(
          'h-11 w-full justify-start gap-2 font-normal hover:translate-y-0',
          !value.date && 'text-muted-foreground',
        )}
      >
        <CalendarDays className="text-muted-foreground" />
        {value.date
          ? `${formatLongDay(value.date)}${value.time ? ` · ${value.time}` : ''}`
          : 'Elegir fecha y hora'}
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Fecha y hora de la visita"
        footer={
          <Button onClick={() => setOpen(false)} disabled={!value.date || !value.time}>
            Listo
          </Button>
        }
      >
        <div className="grid gap-4">
          <Picker
            value={value}
            onChange={onChange}
            windows={windows}
            durationMinutes={durationMinutes}
          />
        </div>
      </ResponsiveDialog>
    </>
  )
}

function Picker({
  value,
  onChange,
  windows,
  durationMinutes,
}: {
  value: DateTimeValue
  onChange: (value: DateTimeValue) => void
  windows?: readonly AvailabilityWindow[]
  durationMinutes: number
}) {
  const today = todayYmd()
  const [month, setMonth] = useState(startOfMonth(value.date || today))
  const days = useMemo(() => monthGridDays(month), [month])
  const availableDows = useMemo(() => new Set((windows ?? []).map((w) => w.dayOfWeek)), [windows])
  const restricted = !!windows && windows.length > 0
  const nowTime = zonedParts(new Date().toISOString()).time
  const focusDay = value.date && days.includes(value.date) ? value.date : today

  const select = (date: string) => onChange({ date, time: value.time })

  const onGridKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const deltas: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: 7,
      ArrowUp: -7,
    }
    const delta = deltas[e.key]
    if (delta === undefined) return
    e.preventDefault()
    const next = addDays(value.date || focusDay, delta)
    if (next < today) return
    if (!sameMonth(next, month)) setMonth(startOfMonth(next))
    select(next)
    const parent = e.currentTarget.parentElement
    requestAnimationFrame(() => parent?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus())
  }

  return (
    <>
      <div className="grid content-start gap-2">
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setMonth(addMonths(month, -1))}
            disabled={month <= startOfMonth(today)}
            aria-label="Mes anterior"
          >
            <ChevronLeft />
          </Button>
          <p className="font-medium text-sm" aria-live="polite">
            {formatMonthYear(month)}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setMonth(addMonths(month, 1))}
            aria-label="Mes siguiente"
          >
            <ChevronRight />
          </Button>
        </div>
        <div
          className="grid grid-cols-7 text-center text-muted-foreground text-xs"
          aria-hidden="true"
        >
          {WEEKDAYS.map((d) => (
            <span key={d} className="py-1">
              {d}
            </span>
          ))}
        </div>
        <fieldset className="grid grid-cols-7 gap-0.5">
          <legend className="sr-only">Elegir día</legend>
          {days.map((day) => {
            const past = day < today
            const selected = day === value.date
            const outside = !sameMonth(day, month)
            const ownerFree = restricted && availableDows.has(dayOfWeek(day))
            return (
              <button
                key={day}
                type="button"
                data-day={day}
                disabled={past}
                aria-pressed={selected}
                onKeyDown={onGridKey}
                aria-label={`${formatLongDay(day)}${ownerFree ? ', el propietario está disponible' : ''}`}
                tabIndex={day === focusDay ? 0 : -1}
                onClick={() => select(day)}
                className={cn(
                  'relative flex aspect-square items-center justify-center rounded-lg text-sm tabular-nums transition-[background-color,color,scale] duration-150 active:scale-95',
                  'hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                  'disabled:pointer-events-none disabled:opacity-35',
                  outside && 'text-muted-foreground',
                  day === today && !selected && 'font-semibold text-primary',
                  selected && 'bg-primary text-primary-foreground hover:bg-primary',
                )}
              >
                {Number(day.slice(8))}
                {ownerFree && !past && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute bottom-1 size-1 rounded-full',
                      selected ? 'bg-primary-foreground' : 'bg-success',
                    )}
                  />
                )}
              </button>
            )
          })}
        </fieldset>
      </div>

      <div className="grid content-start gap-2">
        <p className="font-medium text-sm">
          {value.date ? formatLongDay(value.date) : 'Elige un día'}
          {restricted && (
            <span className="ml-2 font-normal text-muted-foreground text-xs">
              <span className="mr-1 inline-block size-2 rounded-full bg-success align-middle" />
              disponible para el propietario
            </span>
          )}
        </p>
        <fieldset className="grid max-h-64 grid-cols-3 gap-1.5 overflow-y-auto p-0.5 sm:grid-cols-4">
          <legend className="sr-only">Elegir hora</legend>
          {TIME_SLOTS.map((t) => {
            const disabled = !value.date || (value.date === today && t <= nowTime)
            const selected = t === value.time
            const free =
              restricted &&
              !!value.date &&
              isWithinAvailability(windows ?? [], value.date, t, durationMinutes)
            return (
              <button
                key={t}
                type="button"
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => onChange({ date: value.date, time: t })}
                className={cn(
                  'h-9 rounded-lg border text-sm tabular-nums transition-[background-color,border-color,color,scale] duration-150 active:scale-95',
                  'hover:border-ring/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
                  'disabled:pointer-events-none disabled:opacity-35',
                  free && 'border-success/50 bg-success/8',
                  selected && 'border-primary bg-primary text-primary-foreground hover:bg-primary',
                )}
              >
                {t}
              </button>
            )
          })}
        </fieldset>
      </div>
    </>
  )
}
