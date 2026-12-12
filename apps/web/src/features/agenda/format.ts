import type { WeekSlot } from '@inmobiliaria/contracts'
import { DAY_SHORT, DISPLAY_DAYS, formatHour } from '@/features/owners/availability'

/*
 * Textos de la agenda: resumen legible de un horario semanal y fechas en español.
 */

const range = (s: Pick<WeekSlot, 'startTime' | 'endTime'>) =>
  `${formatHour(s.startTime)} – ${formatHour(s.endTime)}`

/**
 * "Lun a vie · 9:00 a. m. – 12:00 p. m." (agrupa días seguidos con las mismas franjas; lunes →
 * domingo). Vacío → `empty`.
 */
export function summarizeWeek(slots: readonly WeekSlot[], empty = 'Ningún día'): string[] {
  const byDay = new Map<number, string>()
  for (const d of DISPLAY_DAYS) {
    const list = slots
      .filter((s) => s.dayOfWeek === d)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map(range)
    if (list.length) byDay.set(d, list.join(', '))
  }
  if (byDay.size === 0) return [empty]
  const out: string[] = []
  let group: { days: number[]; text: string } | null = null
  const flush = () => {
    if (!group) return
    const first = group.days[0] ?? 0
    const last = group.days.at(-1) ?? first
    const days =
      group.days.length === 1
        ? DAY_SHORT[first]
        : `${DAY_SHORT[first]} a ${(DAY_SHORT[last] ?? '').toLowerCase()}`
    out.push(`${days} · ${group.text}`)
    group = null
  }
  for (const d of DISPLAY_DAYS) {
    const text = byDay.get(d)
    if (group && text === group.text) {
      group.days.push(d)
      continue
    }
    flush()
    if (text) group = { days: [d], text }
  }
  flush()
  return out
}

/** Horario del equipo (Configuración › General) como franjas semanales. */
export const teamWeek = (team: { days: number[]; start: string; end: string }): WeekSlot[] =>
  team.days.map((d) => ({ dayOfWeek: d, startTime: team.start, endTime: team.end }))

const dateFmt = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const shortFmt = new Intl.DateTimeFormat('es-CO', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})

/** `2026-12-24` → "jueves, 24 de diciembre". */
export const formatDayLong = (ymd: string) => dateFmt.format(new Date(`${ymd}T12:00:00Z`))
/** `2026-12-24` → "jue, 24 dic". */
export const formatDayShort = (ymd: string) => shortFmt.format(new Date(`${ymd}T12:00:00Z`))

/** Hoy en Bogotá (`AAAA-MM-DD`), para el mínimo de los selectores de fecha. */
export function todayInBogota(now = new Date()): string {
  return new Date(now.getTime() - 5 * 3_600_000).toISOString().slice(0, 10)
}

export { formatHour }
