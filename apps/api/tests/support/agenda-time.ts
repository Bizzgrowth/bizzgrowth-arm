import { colombianHolidays } from '@inmobiliaria/contracts'

/*
 * Fechas deterministas para las pruebas de agenda y recordatorios: la franja de la
 * Ley 2300 y los festivos de Colombia hacen que "ahora + 24 h" dependa del día y la hora en que
 * corre la prueba. Todo en hora de Bogotá (UTC−5 fija).
 */

const DAY = 86_400_000
const isHoliday = (ymd: string) => colombianHolidays(Number(ymd.slice(0, 4))).includes(ymd)
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Fecha local `AAAA-MM-DD` hábil (lun–vie, no festivo) a ≥ `minDays` días de hoy. */
export function businessDay(minDays = 1, accept: (dow: number) => boolean = () => true): string {
  for (let i = minDays; i < minDays + 30; i++) {
    const ymd = ymdOf(Date.now() - 5 * 3_600_000 + i * DAY)
    const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay()
    if (dow >= 1 && dow <= 5 && !isHoliday(ymd) && accept(dow)) return ymd
  }
  throw new Error('sin día hábil')
}

/**
 * Día hábil estrictamente POSTERIOR a `ymd`. `businessDay(2)` y `businessDay(3)` pueden ser el
 * mismo día (un viernes ambos saltan al lunes): para dos días distintos, usar este.
 */
export function businessDayAfter(ymd: string): string {
  const base = Date.parse(`${ymd}T12:00:00Z`)
  for (let i = 1; i < 30; i++) {
    const next = ymdOf(base + i * DAY)
    const dow = new Date(`${next}T12:00:00Z`).getUTCDay()
    if (dow >= 1 && dow <= 5 && !isHoliday(next)) return next
  }
  throw new Error('sin día hábil')
}

/** Instante de `ymd` a la hora local `hhmm` de Bogotá. */
export const bogota = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00-05:00`)

/**
 * Semana hábil completa (lunes a viernes sin festivos) que empieza a ≥ `minDays` días, y la
 * siguiente semana también sin festivos el martes y el jueves (para cupos de dos semanas).
 */
export function businessWeek(minDays = 2): {
  mon: string
  tue: string
  wed: string
  thu: string
  fri: string
  nextTue: string
  nextThu: string
} {
  for (let i = minDays; i < minDays + 120; i++) {
    const mon = ymdOf(Date.now() - 5 * 3_600_000 + i * DAY)
    if (new Date(`${mon}T12:00:00Z`).getUTCDay() !== 1) continue
    const day = (n: number) => ymdOf(Date.parse(`${mon}T12:00:00Z`) + n * DAY)
    const week = [0, 1, 2, 3, 4, 8, 10].map(day)
    if (week.some(isHoliday)) continue
    const [m, tu, w, th, f, ntu, nth] = week as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ]
    return { mon: m, tue: tu, wed: w, thu: th, fri: f, nextTue: ntu, nextThu: nth }
  }
  throw new Error('sin semana hábil')
}

/**
 * Hora de visita que la agenda acepta con los valores por defecto (día hábil a ≥ `minDays` días,
 * dentro del horario del equipo 8–18 h, lejos de festivos y del horizonte de 14 días), en ISO.
 */
export const visitAt = (minDays = 3, hhmm = '10:00') =>
  bogota(businessDay(minDays), hhmm).toISOString()

/**
 * Reloj de prueba "martes a jueves 10:00" con el día siguiente también hábil: la visita a
 * ahora + 24 h y su recordatorio de 24 h caen en la franja y nada es festivo.
 */
export function reminderMorning(): Date {
  for (let i = 1; i < 40; i++) {
    const ymd = businessDay(i, (dow) => dow >= 1 && dow <= 4)
    const next = ymdOf(bogota(ymd, '12:00').getTime() + DAY)
    if (!isHoliday(next)) return bogota(ymd, '10:00')
  }
  throw new Error('sin mañana hábil')
}
