import type { AgendaDayStatus, AgendaLayer, AgendaPreviewDay } from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { listItem } from '@/motion/presets'
import { formatDayShort, formatHour } from '../format'

const STATUS: Record<
  AgendaDayStatus,
  { label: string; variant: 'success' | 'warning' | 'secondary' | 'destructive' }
> = {
  open: { label: 'Con cupos', variant: 'success' },
  full: { label: 'Sin cupos libres', variant: 'warning' },
  closed_holiday: { label: 'Festivo', variant: 'secondary' },
  closed_special: { label: 'Cerrado', variant: 'destructive' },
  no_hours: { label: 'Sin horario', variant: 'secondary' },
}

const MAX_CHIPS = 8

const MISSING: Record<AgendaLayer, string> = {
  advisors: 'ningún asesor atiende (ni el horario del equipo)',
  property: 'el inmueble no recibe visitas (su horario de visitas)',
  owner: 'el propietario no atiende',
}

/** Por qué un día no tiene horario: las capas cerradas o que sus horas no coinciden. */
function whyNoHours(missing: AgendaLayer[]): string {
  if (missing.length === 0) return 'Todas las capas abren, pero sus horas no coinciden.'
  const text = missing.map((m) => MISSING[m]).join('; ')
  return `Sin horario: ${text}.`
}

const short = (h: string) => formatHour(h).replace(' a. m.', ' am').replace(' p. m.', ' pm')

/** Un día de la vista combinada: estado, horario efectivo y las horas que ofrecería el asistente. */
export function AgendaDayCard({ day }: { day: AgendaPreviewDay }) {
  const st = STATUS[day.status]
  const closed = day.status === 'closed_holiday' || day.status === 'closed_special'
  const rest = day.free.length - MAX_CHIPS
  return (
    <m.li
      variants={listItem}
      className={cn(
        'grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-start',
        (closed || day.status === 'no_hours') && 'bg-muted/40',
      )}
    >
      <div className="flex items-center justify-between gap-2 sm:grid sm:justify-start sm:gap-1.5">
        <p className="font-semibold text-sm first-letter:uppercase">{formatDayShort(day.date)}</p>
        <Badge variant={st.variant}>{st.label}</Badge>
      </div>
      <div className="grid min-w-0 gap-2">
        {day.special && (
          <p className="text-sm">
            {day.special.kind === 'closed' ? 'Fecha especial: cerrado' : 'Apertura especial'}
            {day.special.note ? ` · ${day.special.note}` : ''}
          </p>
        )}
        {day.windows.length > 0 ? (
          <p className="text-muted-foreground text-sm">
            Horario de visitas:{' '}
            <span className="font-medium text-foreground">
              {day.windows.map((w) => `${short(w.start)} – ${short(w.end)}`).join(' · ')}
            </span>
          </p>
        ) : (
          !closed && <p className="text-muted-foreground text-sm">{whyNoHours(day.missing)}</p>
        )}
        {day.free.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Horas que ofrecería el Empleado IA">
            {day.free.slice(0, MAX_CHIPS).map((h) => (
              <li
                key={h}
                className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-medium text-success text-xs tabular-nums"
              >
                {short(h)}
              </li>
            ))}
            {rest > 0 && (
              <li className="rounded-md border px-2 py-0.5 text-muted-foreground text-xs">
                +{rest} más
              </li>
            )}
          </ul>
        )}
        {day.taken > 0 && (
          <p className="text-muted-foreground text-xs">
            {day.taken} inicio(s) ocupados por citas o bloqueos.
          </p>
        )}
      </div>
    </m.li>
  )
}
