import { addDaysYmd, localSlot } from '../appointments/slot-time'
import {
  type DayRange,
  dayLabel,
  isPeriod,
  PERIOD_LABELS,
  type Period,
  type PeriodMode,
  periodRange,
  spanLabel,
  weekday,
  ymdOf,
} from './dates'

/*
 * El PERIODO de una consulta del copiloto («hoy», «ayer», «esta semana», «la semana
 * pasada», «desde el lunes»…): (1) de los parámetros de la IA (`period` con nombre, `from`/`to`,
 * `date`), y (2) RED DE SEGURIDAD determinista: si el pedido de la persona nombra un periodo y la
 * consulta llegó SIN periodo, se aplica el que dice el texto: «¿y hoy
 * cuántos llegaron?» salió con las cifras de 30 días). Nunca se responde con datos de todos los
 * tiempos a una pregunta con fecha.
 */

const MAX_RANGE_DAYS = 92

export interface ResolvedPeriod extends DayRange {
  /** El periodo con nombre (null = rango o día explícito). */
  named: Period | null
}

type Now = { now: Date; timezone: string }

/** Parámetros de fecha que puede traer una consulta (si trae alguno, la red no toca nada). */
const DATE_PARAMS = ['period', 'date', 'from', 'to', 'date_from', 'date_to'] as const

export const hasDateParams = (params: Record<string, unknown>) =>
  DATE_PARAMS.some((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')

/** Consultas que entienden un periodo (las demás no lo reciben nunca). */
export const PERIOD_QUERIES = new Set([
  'list_appointments',
  'list_leads',
  'inbox_activity',
  'stats',
  'change_history',
])

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const WEEKDAYS: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
}

/** Reglas en ORDEN (lo más específico primero: «desde ayer» antes que «ayer»). */
const RULES: [RegExp, Period][] = [
  [/\b(semana pasada|semana anterior|pasada semana)\b/, 'last_week'],
  [/\b(proxima semana|semana que viene|siguiente semana|semana entrante)\b/, 'next_week'],
  [/\b(esta semana|en la semana|de la semana|en lo que va de la semana)\b/, 'this_week'],
  [/\b(mes pasado|mes anterior)\b/, 'last_month'],
  [/\b(este mes|en el mes|del mes|en lo que va del mes)\b/, 'this_month'],
  [/\bultim[oa]s? (7|siete) dias\b|\bultima semana\b/, 'last_7_days'],
  [/\bultim[oa]s? (30|treinta) dias\b|\bultimo mes\b/, 'last_30_days'],
  [/\bayer\b/, 'yesterday'],
  [/\b(hoy|hoy en dia|esta manana|esta tarde|esta noche|en el dia de hoy)\b/, 'today'],
]

/**
 * Periodo que nombra un texto de la persona, como parámetros de consulta (`{period}` o
 * `{from, to}`), o null si no nombra ninguno. Determinista (sin IA).
 */
export function detectPeriod(text: string, ctx: Now): Record<string, string> | null {
  const t = fold(text)
  const today = localSlot(ctx.now, ctx.timezone).ymd
  const since =
    /\bdesde (el )?(ayer|antier|anteayer|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.exec(
      t,
    )
  if (since?.[2]) {
    const w = since[2]
    const back =
      w === 'ayer'
        ? 1
        : w === 'antier' || w === 'anteayer'
          ? 2
          : (weekday(today) - (WEEKDAYS[w] ?? 0) + 7) % 7
    return { from: addDaysYmd(today, -back), to: today }
  }
  if (/\b(antier|anteayer|antes de ayer)\b/.test(t)) {
    const d = addDaysYmd(today, -2)
    return { from: d, to: d }
  }
  if (/\bpasado manana\b/.test(t)) {
    const d = addDaysYmd(today, 2)
    return { from: d, to: d }
  }
  for (const [re, period] of RULES) if (re.test(t)) return { period }
  // «mañana» = el día siguiente, salvo «esta mañana», «en/por la mañana» (la de hoy o una franja).
  if (/\bmanana\b/.test(t) && !/\b(esta|la) manana\b/.test(t)) return { period: 'tomorrow' }
  return null
}

/**
 * Rango pedido: periodo con nombre › from/to (`date_from`/`date_to` del historial) › date.
 * `period` también se acepta en español («hoy», «semana pasada»). null = sin fecha; 'bad' = no se
 * entendió.
 */
export function resolvePeriod(
  ctx: Now,
  params: Record<string, unknown>,
  mode: PeriodMode,
): ResolvedPeriod | null | 'bad' {
  let period: unknown = params.period
  let extra: Record<string, unknown> = {}
  if (typeof period === 'string' && period.trim() && !isPeriod(period)) {
    const said = detectPeriod(period, ctx)
    if (!said) return 'bad'
    period = said.period
    extra = said
  }
  if (isPeriod(period)) {
    return { ...periodRange(period, ctx.now, ctx.timezone, mode), named: period }
  }
  const from = ymdOf(extra.from ?? params.from ?? params.date_from)
  const to = ymdOf(extra.to ?? params.to ?? params.date_to)
  if (from || to) {
    const a = from ?? to ?? ''
    const b = to ?? from ?? ''
    const [lo, hi] = a <= b ? [a, b] : [b, a]
    // Fechas AAAA-MM-DD: el orden de texto es el de calendario (tope de MAX_RANGE_DAYS).
    const [end = hi] = [addDaysYmd(lo, MAX_RANGE_DAYS), hi].sort()
    return { from: lo, to: end, named: null }
  }
  const date = ymdOf(params.date)
  if (date) return { from: date, to: date, named: null }
  if (hasDateParams(params)) return 'bad'
  return null
}

/**
 * Cómo se nombra el periodo en un encabezado: «hoy (sábado 6 de diciembre)», «esta semana (del
 * lunes 30 de noviembre al sábado 6 de diciembre)» o «del lunes 1 al …» si fue un rango explícito.
 */
export function periodText(r: ResolvedPeriod, tz: string): string {
  if (!r.named) return spanLabel(r.from, r.to, tz)
  const days = r.from === r.to ? dayLabel(r.from, tz) : spanLabel(r.from, r.to, tz)
  return `${PERIOD_LABELS[r.named]} (${days})`
}

/**
 * Red de seguridad (punto 5): a una consulta que entiende periodos y llegó SIN fecha se le
 * aplica el periodo que nombra el pedido de la persona. Si ya trae uno, no se toca.
 */
export function withAskedPeriod(
  op: { action: string; params: Record<string, unknown> },
  asked: string | undefined,
  ctx: Now,
): { action: string; params: Record<string, unknown>; applied: boolean } {
  if (!asked || !PERIOD_QUERIES.has(op.action) || hasDateParams(op.params)) {
    return { ...op, applied: false }
  }
  const p = detectPeriod(asked, ctx)
  if (!p) return { ...op, applied: false }
  // El historial usa date_from/date_to.
  const params = op.action === 'change_history' && p.from ? { date_from: p.from, date_to: p.to } : p
  return { action: op.action, params: { ...op.params, ...params }, applied: true }
}
