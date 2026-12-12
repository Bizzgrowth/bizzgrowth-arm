import { APP_TIMEZONE } from '@/features/properties/format'

/*
 * Fechas de citas en la zona del tenant (America/Bogota por defecto). Las fechas "de
 * calendario" se manejan como texto `YYYY-MM-DD` (sin zona) y se convierten a ISO solo al
 * hablar con la API. La aritmética de días usa UTC para no depender de la zona del navegador.
 */

const partsFmt = new Map<string, Intl.DateTimeFormat>()
function fmtFor(tz: string) {
  let f = partsFmt.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    partsFmt.set(tz, f)
  }
  return f
}

function partsOf(date: Date, tz: string) {
  const out: Record<string, string> = {}
  for (const p of fmtFor(tz).formatToParts(date)) out[p.type] = p.value
  return {
    y: Number(out.year),
    mo: Number(out.month),
    d: Number(out.day),
    h: Number(out.hour) % 24,
    mi: Number(out.minute),
    s: Number(out.second),
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Desfase (ms) de la zona respecto a UTC en un instante dado. */
function offsetMs(date: Date, tz: string): number {
  const p = partsOf(date, tz)
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s)
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

/** ISO → fecha y hora locales de la zona (`{ date: '2026-11-07', time: '15:30' }`). */
export function zonedParts(iso: string, tz = APP_TIMEZONE): { date: string; time: string } {
  const p = partsOf(new Date(iso), tz)
  return { date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`, time: `${pad(p.h)}:${pad(p.mi)}` }
}

/** Fecha `YYYY-MM-DD` + hora `HH:MM` locales de la zona → ISO UTC. */
export function zonedToIso(date: string, time: string, tz = APP_TIMEZONE): string {
  const [y = 0, mo = 1, d = 1] = date.split('-').map(Number)
  const [h = 0, mi = 0] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  // Dos pasadas para cubrir cambios de horario (Bogotá no tiene, pero el tenant podría).
  let ts = guess - offsetMs(new Date(guess), tz)
  ts = guess - offsetMs(new Date(ts), tz)
  return new Date(ts).toISOString()
}

/** Hoy (`YYYY-MM-DD`) en la zona del tenant. */
export function todayYmd(tz = APP_TIMEZONE, now = new Date()): string {
  return zonedParts(now.toISOString(), tz).date
}

export function isYmd(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
}

const ymdToUtc = (ymd: string) => {
  const [y = 0, m = 1, d = 1] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const utcToYmd = (ts: number) => new Date(ts).toISOString().slice(0, 10)

export const addDays = (ymd: string, n: number) => utcToYmd(ymdToUtc(ymd) + n * 86_400_000)

/** Día de la semana (0 = domingo … 6 = sábado), como `dayOfWeek` del contrato. */
export const dayOfWeek = (ymd: string) => new Date(ymdToUtc(ymd)).getUTCDay()

export function addMonths(ymd: string, n: number): string {
  const d = new Date(ymdToUtc(ymd))
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate()
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay))
  return utcToYmd(target.getTime())
}

/** Lunes de la semana de `ymd` (semana colombiana: lunes a domingo). */
export const startOfWeek = (ymd: string) => addDays(ymd, -((dayOfWeek(ymd) + 6) % 7))

export const startOfMonth = (ymd: string) => `${ymd.slice(0, 7)}-01`

export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)

/** 42 días (6 semanas) que muestra la cuadrícula mensual de `ymd`. */
export function monthGridDays(ymd: string): string[] {
  const first = startOfWeek(startOfMonth(ymd))
  return Array.from({ length: 42 }, (_, i) => addDays(first, i))
}

export function weekDays(ymd: string): string[] {
  const first = startOfWeek(ymd)
  return Array.from({ length: 7 }, (_, i) => addDays(first, i))
}

/** Rango `[from, to)` en ISO para pedir el calendario visible. */
export function visibleRange(mode: 'month' | 'week', ymd: string, tz = APP_TIMEZONE) {
  const days = mode === 'month' ? monthGridDays(ymd) : weekDays(ymd)
  const first = days[0] ?? ymd
  const last = days[days.length - 1] ?? ymd
  return { from: zonedToIso(first, '00:00', tz), to: zonedToIso(addDays(last, 1), '00:00', tz) }
}

export const timeToMinutes = (t: string) => {
  const [h = 0, m = 0] = t.split(':').map(Number)
  return h * 60 + m
}

export const minutesToTime = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`

/** Franjas de 30 min entre 07:00 y 19:30 (selector de hora). */
export const TIME_SLOTS = Array.from({ length: 26 }, (_, i) => minutesToTime(7 * 60 + i * 30))

const longDay = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const monthYear = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
})
const shortDay = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
})
const dayMonth = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
})

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "Sábado, 7 de noviembre". */
export const formatLongDay = (ymd: string) => cap(longDay.format(ymdToUtc(ymd)))
/** "Noviembre de 2026". */
export const formatMonthYear = (ymd: string) => cap(monthYear.format(ymdToUtc(ymd)))
/** "sáb 7". */
export const formatShortDay = (ymd: string) => shortDay.format(ymdToUtc(ymd))
/** "7 nov". */
export const formatDayMonth = (ymd: string) => dayMonth.format(ymdToUtc(ymd))

/** Título del periodo visible ("Noviembre de 2026" o "2 – 8 nov 2026"). */
export function periodTitle(mode: 'month' | 'week', ymd: string): string {
  if (mode === 'month') return formatMonthYear(ymd)
  const days = weekDays(ymd)
  const first = days[0] ?? ymd
  const last = days[6] ?? ymd
  return `${formatDayMonth(first)} – ${formatDayMonth(last)} ${last.slice(0, 4)}`
}
