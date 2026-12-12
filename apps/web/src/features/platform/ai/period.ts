import type { AiSpendBucket } from '@inmobiliaria/contracts'

/*
 * Períodos del panel de gasto: Hoy, Semana (lunes a domingo), Mes, Año o un rango
 * libre. Fechas `AAAA-MM-DD` del calendario local; `shift` mueve al período anterior/siguiente.
 */

export type PeriodPreset = 'day' | 'week' | 'month' | 'year' | 'range'

export interface Period {
  preset: PeriodPreset
  from: string
  to: string
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  day: 'Día',
  week: 'Semana',
  month: 'Mes',
  year: 'Año',
  range: 'Rango',
}

const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12)
}

/** Período del preset que contiene `anchor`. */
export function periodOf(preset: Exclude<PeriodPreset, 'range'>, anchor: Date): Period {
  const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 12)
  if (preset === 'day') return { preset, from: ymd(d), to: ymd(d) }
  if (preset === 'week') {
    const start = new Date(d)
    start.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    return { preset, from: ymd(start), to: ymd(end) }
  }
  if (preset === 'month') {
    return {
      preset,
      from: ymd(new Date(d.getFullYear(), d.getMonth(), 1, 12)),
      to: ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)),
    }
  }
  return { preset, from: `${d.getFullYear()}-01-01`, to: `${d.getFullYear()}-12-31` }
}

/** Período anterior (`-1`) o siguiente (`1`). El rango se mueve en su misma cantidad de días. */
export function shift(p: Period, dir: -1 | 1): Period {
  const from = parseYmd(p.from)
  if (p.preset === 'range') {
    const days = Math.round((parseYmd(p.to).getTime() - from.getTime()) / 86_400_000) + 1
    const a = new Date(from)
    a.setDate(a.getDate() + dir * days)
    const b = new Date(a)
    b.setDate(a.getDate() + days - 1)
    return { preset: 'range', from: ymd(a), to: ymd(b) }
  }
  const a = new Date(from)
  if (p.preset === 'day') a.setDate(a.getDate() + dir)
  if (p.preset === 'week') a.setDate(a.getDate() + 7 * dir)
  if (p.preset === 'month') a.setMonth(a.getMonth() + dir)
  if (p.preset === 'year') a.setFullYear(a.getFullYear() + dir)
  return periodOf(p.preset, a)
}

/** Agrupación de la gráfica: por día hasta ~2 meses, por semana hasta 1 año, luego por mes. */
export function bucketOf(p: Period): AiSpendBucket {
  if (p.preset === 'year') return 'month'
  if (p.preset !== 'range') return 'day'
  const days = (parseYmd(p.to).getTime() - parseYmd(p.from).getTime()) / 86_400_000 + 1
  if (days <= 62) return 'day'
  if (days <= 366) return 'week'
  return days <= 1830 ? 'month' : 'year'
}

const fmtDay = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
const fmtDayYear = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const fmtMonth = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' })

/** Texto del período («28 nov 2026», «23 – 29 nov», «noviembre de 2026», «2026»). */
export function periodLabel(p: Period): string {
  const a = parseYmd(p.from)
  const b = parseYmd(p.to)
  if (p.preset === 'day') return fmtDayYear.format(a)
  if (p.preset === 'month') return fmtMonth.format(a)
  if (p.preset === 'year') return String(a.getFullYear())
  return `${fmtDay.format(a)} – ${fmtDayYear.format(b)}`
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Etiqueta corta de un punto de la serie según la agrupación («28 nov», «nov», «2026»). */
export function bucketLabel(start: string, bucket: AiSpendBucket): string {
  const d = parseYmd(start)
  if (bucket === 'month') return MONTHS[d.getMonth()] ?? ''
  if (bucket === 'year') return String(d.getFullYear())
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}
