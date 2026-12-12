/*
 * DÍAS HÁBILES EN COLOMBIA: plazos de las consultas y reclamos de los titulares de datos
 * (Ley 1581 de 2012, arts. 14 y 15). Sin dependencias (lo usan la API y la web).
 *
 * Día hábil = lunes a viernes que no sea festivo nacional. Festivos (Ley 51 de 1983, "Ley
 * Emiliani", y los de Semana Santa):
 *  - fijos: 1 ene, 1 may, 20 jul, 7 ago, 8 dic, 25 dic;
 *  - trasladables al lunes siguiente (si no caen en lunes): 6 ene, 19 mar, 29 jun, 15 ago,
 *    12 oct, 1 nov, 11 nov;
 *  - según la Pascua: Jueves y Viernes Santo (no se trasladan); Ascensión (+39 → lunes, +43),
 *    Corpus Christi (+60 → +64) y Sagrado Corazón (+68 → +71).
 * Los sábados NO son hábiles (criterio general de la administración pública colombiana).
 * Las fechas son de calendario en la zona de Bogotá (UTC−5 fija, sin horario de verano).
 */

const DAY_MS = 86_400_000
const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000

/** Fecha AAAA-MM-DD → instante UTC de su medianoche (para aritmética de días). */
function toUtc(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) throw new Error(`Fecha inválida: ${isoDate}`)
  return Date.UTC(y, m - 1, d)
}

const toIso = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10)

/** Domingo de Pascua (algoritmo anónimo gregoriano, Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return toIso(Date.UTC(year, month - 1, day))
}

/** Lunes siguiente (o el mismo día si ya es lunes). */
function nextMonday(utcMs: number): number {
  const dow = new Date(utcMs).getUTCDay()
  return dow === 1 ? utcMs : utcMs + ((8 - dow) % 7) * DAY_MS
}

const holidayCache = new Map<number, ReadonlySet<string>>()

/** Festivos nacionales de Colombia de un año (AAAA-MM-DD, ordenados). */
export function colombianHolidays(year: number): string[] {
  return [...holidaySet(year)].sort()
}

function holidaySet(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const fixed = ['01-01', '05-01', '07-20', '08-07', '12-08', '12-25']
  const movable = ['01-06', '03-19', '06-29', '08-15', '10-12', '11-01', '11-11']
  const out = new Set<string>(fixed.map((md) => `${year}-${md}`))
  for (const md of movable) out.add(toIso(nextMonday(toUtc(`${year}-${md}`))))
  const easter = toUtc(easterSunday(year))
  for (const offset of [-3, -2, 43, 64, 71]) out.add(toIso(easter + offset * DAY_MS))
  holidayCache.set(year, out)
  return out
}

/** ¿Es festivo nacional en Colombia? (AAAA-MM-DD; consulta en caché por año). */
export function isColombianHoliday(isoDate: string): boolean {
  return holidaySet(Number(isoDate.slice(0, 4))).has(isoDate)
}

/** ¿Es día hábil en Colombia? (lunes a viernes no festivo). */
export function isColombianBusinessDay(isoDate: string): boolean {
  const utc = toUtc(isoDate)
  const dow = new Date(utc).getUTCDay()
  if (dow === 0 || dow === 6) return false
  return !holidaySet(new Date(utc).getUTCFullYear()).has(isoDate)
}

/**
 * Fecha en que vence un término de `days` días hábiles contado desde `isoDate` (la fecha de
 * recibo): se cuenta desde el día siguiente y el resultado es el último día hábil del término.
 */
export function addColombianBusinessDays(isoDate: string, days: number): string {
  if (!Number.isInteger(days) || days < 0) throw new Error('Días hábiles inválidos')
  let utc = toUtc(isoDate)
  let left = days
  while (left > 0) {
    utc += DAY_MS
    if (isColombianBusinessDay(toIso(utc))) left--
  }
  return toIso(utc)
}

/**
 * Días hábiles que faltan desde `fromIso` (exclusive) hasta `toIso` (inclusive). 0 = vence hoy
 * o ya venció; negativo = días hábiles de retraso.
 */
export function colombianBusinessDaysBetween(fromIso: string, toIsoDate: string): number {
  const from = toUtc(fromIso)
  const to = toUtc(toIsoDate)
  if (from === to) return 0
  const step = to > from ? DAY_MS : -DAY_MS
  let n = 0
  for (let t = from + step; step > 0 ? t <= to : t >= to; t += step) {
    if (isColombianBusinessDay(toIso(t))) n += step > 0 ? 1 : -1
  }
  return n
}

/** Fecha de calendario (AAAA-MM-DD) de un instante en Bogotá. */
export function bogotaDate(at: Date): string {
  return toIso(at.getTime() + BOGOTA_OFFSET_MS)
}
