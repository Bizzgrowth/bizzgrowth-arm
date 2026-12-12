import { addDaysYmd, localSlot, zonedDate } from '../appointments/slot-time'

/*
 * Fechas como las dice una persona («lunes 7 de diciembre»), nunca ISO (P18), y los
 * periodos con nombre que la IA pide por su nombre en vez de calcular fechas (P7: flash-lite copiaba
 * la fecha del ejemplo y «esta semana» salía como «No hay citas del domingo»).
 * UN SOLO cálculo de periodos para TODAS las consultas del copiloto (citas, clientes nuevos,
 * mensajes, estadísticas, historial), siempre en el SERVIDOR y en la zona de la inmobiliaria.
 */

const YMD = /^\d{4}-\d{2}-\d{2}$/
export const ymdOf = (v: unknown) => (typeof v === 'string' && YMD.test(v.trim()) ? v.trim() : null)

/** «lunes 7 de diciembre» (día local de la inmobiliaria). */
export function dayLabel(ymd: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(zonedDate(ymd, 12 * 60, timeZone))
  } catch {
    return ymd
  }
}

/** «del lunes 7 de diciembre» o «del lunes 7 de diciembre al domingo 13 de diciembre». */
export const spanLabel = (from: string, to: string, tz: string) =>
  from === to ? `del ${dayLabel(from, tz)}` : `del ${dayLabel(from, tz)} al ${dayLabel(to, tz)}`

/** 0 = domingo … 6 = sábado (de una fecha AAAA-MM-DD, sin zona). */
export const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay()

export const PERIODS = [
  'today',
  'yesterday',
  'tomorrow',
  'this_week',
  'last_week',
  'next_week',
  'this_month',
  'last_month',
  'last_7_days',
  'last_30_days',
] as const
export type Period = (typeof PERIODS)[number]
export const isPeriod = (v: unknown): v is Period =>
  typeof v === 'string' && (PERIODS as readonly string[]).includes(v)

/** Cómo lo dice una persona (encabezados: «Clientes nuevos hoy», «Mensajes de ayer»…). */
export const PERIOD_LABELS: Record<Period, string> = {
  today: 'hoy',
  yesterday: 'ayer',
  tomorrow: 'mañana',
  this_week: 'esta semana',
  last_week: 'la semana pasada',
  next_week: 'la próxima semana',
  this_month: 'este mes',
  last_month: 'el mes pasado',
  last_7_days: 'los últimos 7 días',
  last_30_days: 'los últimos 30 días',
}

/**
 * `agenda` = lo que VIENE (citas): «esta semana» = de hoy al domingo y «este mes» = de hoy a fin
 * de mes. `activity` = lo que YA PASÓ (clientes nuevos, mensajes, estadísticas, historial): «esta
 * semana» = del lunes a hoy y «este mes» = del 1 a hoy. Los demás periodos son iguales en ambos.
 */
export type PeriodMode = 'agenda' | 'activity'

export interface DayRange {
  from: string
  to: string
}

/** Último día del mes de una fecha AAAA-MM-DD. */
const monthEnd = (ymd: string) => {
  const [y, m] = ymd.split('-').map(Number) as [number, number]
  return `${ymd.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/**
 * Rango (días locales, ambos incluidos) de un periodo con nombre. Semanas de LUNES a DOMINGO (como
 * el Dashboard). En modo `agenda`, un sábado o un domingo «esta semana» es
 * la que viene (hasta el domingo siguiente): así habla el equipo el fin de semana («¿qué citas
 * tenemos esta semana?» el sábado en la noche = las de los próximos días). En modo
 * `activity` («¿cómo nos fue esta semana?») es la semana EN CURSO del lunes a hoy (el domingo,
 * de lunes a domingo): la que termina, nunca la que no ha empezado.
 */
export function periodRange(
  period: Period,
  now: Date,
  tz: string,
  mode: PeriodMode = 'agenda',
): DayRange {
  const today = localSlot(now, tz).ymd
  const dow = weekday(today)
  const sunday = addDaysYmd(today, (7 - dow) % 7)
  const monday = addDaysYmd(today, -((dow + 6) % 7))
  const day = (n: number) => {
    const d = addDaysYmd(today, n)
    return { from: d, to: d }
  }
  switch (period) {
    case 'today':
      return day(0)
    case 'yesterday':
      return day(-1)
    case 'tomorrow':
      return day(1)
    case 'this_week':
      if (mode === 'activity') return { from: monday, to: today }
      return { from: today, to: dow === 6 || dow === 0 ? addDaysYmd(sunday, 7) : sunday }
    case 'last_week':
      return { from: addDaysYmd(monday, -7), to: addDaysYmd(monday, -1) }
    case 'next_week': {
      const next = addDaysYmd(sunday, 1)
      return { from: next, to: addDaysYmd(next, 6) }
    }
    case 'this_month':
      return mode === 'activity'
        ? { from: `${today.slice(0, 8)}01`, to: today }
        : { from: today, to: monthEnd(today) }
    case 'last_month': {
      const end = addDaysYmd(`${today.slice(0, 8)}01`, -1)
      return { from: `${end.slice(0, 8)}01`, to: end }
    }
    case 'last_7_days':
      return { from: addDaysYmd(today, -6), to: today }
    case 'last_30_days':
      return { from: addDaysYmd(today, -29), to: today }
  }
}

/** Instantes del rango: desde la medianoche local de `from` hasta la de después de `to` (excluida). */
export const rangeBounds = (r: DayRange, tz: string) => ({
  since: zonedDate(r.from, 0, tz),
  until: zonedDate(addDaysYmd(r.to, 1), 0, tz),
})
