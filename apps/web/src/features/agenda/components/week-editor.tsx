import { Copy, Plus, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { TimeField } from '@/components/ui/time-field'
import {
  copyToWeekdays,
  DAY_NAMES,
  DISPLAY_DAYS,
  suggestRange,
  type TimeRange,
  type WeekDraft,
} from '@/features/owners/availability'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'

/**
 * Editor de franjas semanales (controlado), el mismo para el propietario, el asesor y el
 * horario de visitas de un inmueble o proyecto: franjas por día (agregar/quitar), copia a
 * días hábiles y errores en vivo (`validateWeek`). Lunes → domingo en pantalla.
 */
export function WeekEditor({
  week,
  onChange,
  errors,
  disabled = false,
  emptyLabel = 'No disponible',
}: {
  week: WeekDraft
  onChange: (next: WeekDraft) => void
  errors: Record<string, string>
  disabled?: boolean
  emptyLabel?: string
}) {
  const id = useId()
  const setDay = (day: number, fn: (ranges: TimeRange[]) => TimeRange[]) =>
    onChange({ ...week, [day]: fn(week[day] ?? []) })
  const updateRange = (day: number, key: string, patch: Partial<TimeRange>) =>
    setDay(day, (ranges) => ranges.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <ul
      className={cn('grid gap-2', disabled && 'pointer-events-none opacity-55')}
      aria-label="Franjas por día"
      aria-disabled={disabled || undefined}
    >
      {DISPLAY_DAYS.map((day) => {
        const ranges = week[day] ?? []
        const name = DAY_NAMES[day]
        return (
          <li
            key={day}
            className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[6.5rem_1fr] sm:items-start"
          >
            <div className="flex items-center justify-between gap-2 sm:h-9">
              <span className="font-medium text-sm">{name}</span>
              <span className="text-muted-foreground text-xs sm:hidden">
                {ranges.length === 0 ? emptyLabel : `${ranges.length} franja(s)`}
              </span>
            </div>
            <div className="grid gap-2">
              <AnimatePresence initial={false}>
                {ranges.map((r, i) => {
                  const error = errors[r.key]
                  const errorId = `${id}-${r.key}-error`
                  return (
                    <m.div
                      key={r.key}
                      layout
                      variants={listItem}
                      initial="hidden"
                      animate="visible"
                      exit="exit"
                      className="grid gap-1"
                    >
                      <div className="flex items-center gap-2">
                        <TimeField
                          value={r.start}
                          aria-label={`${name}: inicio de la franja ${i + 1}`}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                          onChange={(v) => updateRange(day, r.key, { start: v })}
                          className="h-9 w-full max-w-36"
                        />
                        <span className="text-muted-foreground text-sm" aria-hidden="true">
                          a
                        </span>
                        <TimeField
                          value={r.end}
                          aria-label={`${name}: fin de la franja ${i + 1}`}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                          onChange={(v) => updateRange(day, r.key, { end: v })}
                          className="h-9 w-full max-w-36"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Quitar franja ${i + 1} del ${name}`}
                          onClick={() => setDay(day, (rs) => rs.filter((x) => x.key !== r.key))}
                        >
                          <X />
                        </Button>
                      </div>
                      {error && (
                        <p
                          id={errorId}
                          role="alert"
                          className="font-medium text-destructive text-xs"
                        >
                          {error}
                        </p>
                      )}
                    </m.div>
                  )
                })}
              </AnimatePresence>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDay(day, (rs) => [...rs, suggestRange(rs)])}
                  aria-label={`Agregar franja el ${name}`}
                >
                  <Plus />
                  Franja
                </Button>
                {ranges.length > 0 && day >= 1 && day <= 5 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onChange(copyToWeekdays(week, day))}
                    title="Reemplaza las franjas de lunes a viernes"
                  >
                    <Copy />
                    Copiar a días hábiles
                  </Button>
                )}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
