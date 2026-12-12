import type { AgendaLayer, TimeRange } from '@inmobiliaria/contracts'
import { checkSchedule, checkSlot, type DayWindow, type SlotInput } from './availability'
import { localSlot, zonedDate } from './slot-time'

/*
 * Vista «¿cuándo se pueden agendar visitas?» — función pura, sin BD. Recorre el día con
 * el MISMO paso y las MISMAS reglas que el asistente (`availability.ts`), así lo que muestra el
 * panel es exactamente lo que el asistente ofrecería:
 *  - `windows`: horario efectivo de visitas (todas las capas, sin contar lo ocupado);
 *  - `free`: horas de inicio libres ahora (anticipación, horizonte, citas y bloqueos);
 *  - `taken`: inicios del horario que ya no sirven por citas o bloqueos.
 */

const DAY_MINUTES = 24 * 60

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

export interface DayBreakdown {
  windows: TimeRange[]
  free: string[]
  taken: number
  missing: AgendaLayer[]
}

const opens = (w: DayWindow[], dow: number) => w.some((x) => x.dayOfWeek === dow)

/** Capas sin ninguna franja ese día (con apertura especial solo cuenta el propietario). */
function missingLayers(input: SlotInput, ymd: string): AgendaLayer[] {
  const { timezone, specialOpen } = input.rules
  const dow = localSlot(zonedDate(ymd, 12 * 60, timezone), timezone).dayOfWeek
  const out: AgendaLayer[] = []
  const special = specialOpen.has(ymd)
  if (!special && !input.advisors.some((a) => opens(a.windows, dow))) out.push('advisors')
  if (!special && input.propertyWindows.length > 0 && !opens(input.propertyWindows, dow)) {
    out.push('property')
  }
  if (input.ownerWindows.length > 0 && !opens(input.ownerWindows, dow)) out.push('owner')
  return out
}

export function dayBreakdown(input: SlotInput, ymd: string): DayBreakdown {
  const { rules } = input
  const windows: TimeRange[] = []
  const free: string[] = []
  let taken = 0
  let open: { start: number; end: number } | null = null
  for (let m = 0; m + rules.durationMinutes <= DAY_MINUTES; m += rules.stepMinutes) {
    const at = zonedDate(ymd, m, rules.timezone)
    if (!checkSchedule(input, at).ok) continue
    const end = m + rules.durationMinutes
    if (open && m <= open.end) open.end = Math.max(open.end, end)
    else {
      if (open) windows.push({ start: hhmm(open.start), end: hhmm(open.end) })
      open = { start: m, end }
    }
    const slot = checkSlot(input, at)
    if (slot.ok) free.push(hhmm(m))
    else if (slot.reason === 'slot_taken') taken += 1
  }
  if (open) windows.push({ start: hhmm(open.start), end: hhmm(Math.min(open.end, 23 * 60 + 59)) })
  return { windows, free, taken, missing: windows.length ? [] : missingLayers(input, ymd) }
}
