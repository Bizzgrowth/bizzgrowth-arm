import type { TeamDailySummary } from '@inmobiliaria/contracts'

/*
 * ¿Toca enviar el resumen diario? (puro). Todo en la zona horaria de la inmobiliaria: el
 * día de la semana, la fecha (clave del envío: una vez por día local) y la hora configurada. El
 * trabajo corre cada 5 min; si el servidor estuvo caído, el resumen sale tarde solo dentro de
 * `LATE_WINDOW_MINUTES` (después ya no tiene sentido: «el resumen de la mañana» a la noche).
 */

export const LATE_WINDOW_MINUTES = 180

export interface LocalParts {
  /** AAAA-MM-DD local. */
  date: string
  /** 0=domingo … 6=sábado. */
  weekday: number
  /** Minutos desde la medianoche local. */
  minutes: number
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Fecha, día de la semana y minuto local de `now` en `timeZone` (Bogotá si la zona no sirve). */
export function localParts(now: Date, timeZone: string): LocalParts {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
  } catch {
    return localParts(now, 'America/Bogota')
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const hour = Number(get('hour')) % 24
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: WEEKDAYS[get('weekday')] ?? 0,
    minutes: hour * 60 + Number(get('minute')),
  }
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/**
 * `dateKey` si el resumen de hoy (local) debe salir ahora: encendido, hoy es uno de los días
 * elegidos, ya pasó la hora y no más de `LATE_WINDOW_MINUTES` después. Si ya salió lo decide
 * el reclamo atómico (`claims.ts`), no esta función.
 */
export function dailyDue(
  daily: Pick<TeamDailySummary, 'enabled' | 'time' | 'days'>,
  now: Date,
  timeZone: string,
): { dateKey: string; weekday: number } | null {
  if (!daily.enabled) return null
  const local = localParts(now, timeZone)
  if (!daily.days.includes(local.weekday)) return null
  const start = toMinutes(daily.time)
  if (local.minutes < start || local.minutes >= start + LATE_WINDOW_MINUTES) return null
  return { dateKey: local.date, weekday: local.weekday }
}
