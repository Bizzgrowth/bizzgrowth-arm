import type { AvailabilitySlot, AvailabilitySlotRow } from '@inmobiliaria/contracts'

/*
 * Lógica pura del editor de disponibilidad semanal. `dayOfWeek` sigue el contrato
 * (0 = domingo … 6 = sábado); en pantalla se muestra de lunes a domingo.
 */

export const DAY_NAMES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const
export const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const

/** Orden de presentación: lunes → domingo. */
export const DISPLAY_DAYS = [1, 2, 3, 4, 5, 6, 0] as const
export const WEEKDAYS = [1, 2, 3, 4, 5] as const

export interface TimeRange {
  key: string
  start: string
  end: string
}

/** Franjas por día (`0..6`). */
export type WeekDraft = Record<number, TimeRange[]>

let keySeq = 0
export const rangeKey = () => {
  keySeq += 1
  return `r${keySeq}`
}

export function emptyWeek(): WeekDraft {
  return { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }
}

export function slotsToDraft(
  slots: readonly Pick<AvailabilitySlotRow, 'dayOfWeek' | 'startTime' | 'endTime'>[],
): WeekDraft {
  const week = emptyWeek()
  const sorted = [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime))
  for (const s of sorted) {
    week[s.dayOfWeek]?.push({ key: rangeKey(), start: s.startTime, end: s.endTime })
  }
  return week
}

export function draftToSlots(week: WeekDraft): AvailabilitySlot[] {
  const out: AvailabilitySlot[] = []
  for (let day = 0; day <= 6; day++) {
    const ranges = [...(week[day] ?? [])].sort((a, b) => a.start.localeCompare(b.start))
    for (const r of ranges) out.push({ dayOfWeek: day, startTime: r.start, endTime: r.end })
  }
  return out
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Errores por franja (clave → mensaje): hora inválida, fin no posterior al inicio o cruce con
 * otra franja del mismo día (misma regla que `availabilityReplaceSchema`).
 */
export function validateRanges(ranges: readonly TimeRange[]): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const r of ranges) {
    if (!TIME_RE.test(r.start) || !TIME_RE.test(r.end)) {
      errors[r.key] = 'Completa la hora de inicio y fin'
    } else if (r.end <= r.start) {
      errors[r.key] = 'La hora final debe ser posterior a la inicial'
    }
  }
  for (const key of findOverlaps(ranges.filter((r) => !errors[r.key]))) {
    errors[key] = 'Se cruza con otra franja del mismo día'
  }
  return errors
}

/** Claves de las franjas que se solapan con alguna otra (los bordes que se tocan no cuentan). */
export function findOverlaps(ranges: readonly TimeRange[]): Set<string> {
  const out = new Set<string>()
  const sorted = [...ranges].sort((a, b) => a.start.localeCompare(b.start))
  let maxEnd = ''
  let maxKey = ''
  for (const r of sorted) {
    if (maxKey && r.start < maxEnd) {
      out.add(r.key)
      out.add(maxKey)
    }
    if (r.end > maxEnd) {
      maxEnd = r.end
      maxKey = r.key
    }
  }
  return out
}

export function validateWeek(week: WeekDraft): Record<string, string> {
  let all: Record<string, string> = {}
  for (let day = 0; day <= 6; day++) all = { ...all, ...validateRanges(week[day] ?? []) }
  return all
}

/** Copia las franjas de `fromDay` a lunes–viernes (sustituye las existentes). */
export function copyToWeekdays(week: WeekDraft, fromDay: number): WeekDraft {
  const source = week[fromDay] ?? []
  const next: WeekDraft = { ...week }
  for (const day of WEEKDAYS) {
    if (day === fromDay) continue
    next[day] = source.map((r) => ({ key: rangeKey(), start: r.start, end: r.end }))
  }
  return next
}

/** Siguiente franja sugerida al agregar: 1 h después de la última (o 09:00–12:00). */
export function suggestRange(ranges: readonly TimeRange[]): TimeRange {
  const last = [...ranges].sort((a, b) => a.end.localeCompare(b.end)).at(-1)
  if (!last || !TIME_RE.test(last.end)) return { key: rangeKey(), start: '09:00', end: '12:00' }
  const [h = 0, m = 0] = last.end.split(':').map(Number)
  const startH = Math.min(h + 1, 22)
  const endH = Math.min(startH + 2, 23)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { key: rangeKey(), start: `${pad(startH)}:${pad(m)}`, end: `${pad(endH)}:${pad(m)}` }
}

/** `14:00` → `2:00 p. m.` */
export function formatHour(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  const suffix = h < 12 ? 'a. m.' : 'p. m.'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}
