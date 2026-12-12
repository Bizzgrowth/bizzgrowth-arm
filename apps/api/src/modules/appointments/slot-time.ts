/*
 * Hora local de la inmobiliaria para la agenda. Corrige el hallazgo de
 * `messaging/appointments/store.ts` (`localParts(iso)` usaba el desfase del TEXTO recibido: una
 * hora enviada en UTC caía en otra franja): todo se calcula en la zona IANA del tenant, también
 * con cambio de horario (Bogotá no tiene, otras zonas sí). Funciones puras, sin BD.
 */

const DAY_MS = 86_400_000

/** Minutos desde la medianoche local (`HH:MM` → 0…1439). */
export const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

// Un formateador por zona (crearlos es lo caro: la agenda evalúa miles de cupos por consulta).
const formatters = new Map<string, Intl.DateTimeFormat>()
function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(timeZone, f)
  }
  return f
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function partsOf(at: Date, timeZone: string) {
  const parts = formatterOf(timeZone).formatToParts(at)
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? ''
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAYS[get('weekday')] ?? 0,
  }
}

/** Desfase de la zona en un instante, en minutos (Bogotá = −300). */
export function offsetMinutes(at: Date, timeZone: string): number {
  const p = partsOf(at, timeZone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000)
}

/** Instante de la fecha local `ymd` a `minute` minutos de su medianoche, en `timeZone`. */
export function zonedDate(ymd: string, minute: number, timeZone: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1, 0, minute)
  const first = offsetMinutes(new Date(guess), timeZone)
  const at = guess - first * 60_000
  const second = offsetMinutes(new Date(at), timeZone)
  return new Date(second === first ? at : guess - second * 60_000)
}

/** Suma días a una fecha de calendario `AAAA-MM-DD`. */
export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

/** ISO con el desfase de la zona: `T10:00:00-05:00` (lo que ve la IA y el panel). */
export function isoInZone(at: Date, timeZone: string): string {
  const off = offsetMinutes(at, timeZone)
  const local = new Date(at.getTime() + off * 60_000).toISOString().slice(0, 19)
  const sign = off < 0 ? '-' : '+'
  const abs = Math.abs(off)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${local}${sign}${hh}:${mm}`
}

/** "sábado, 28 de noviembre, 10:00 a. m." (sin año: el horizonte es de semanas). */
export function slotLabel(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: 'numeric',
      minute: '2-digit',
    }).format(at)
  } catch {
    return at.toISOString()
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Fecha local, día de la semana y minuto del día de un instante. */
export function localSlot(at: Date, timeZone: string) {
  const p = partsOf(at, timeZone)
  return {
    ymd: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    dayOfWeek: p.weekday,
    minute: p.hour * 60 + p.minute,
  }
}
