import { isColombianHoliday } from './business-days'

/*
 * Franja para mensajes PROACTIVOS al cliente (Ley 2300 de 2023, art. 3): lunes a viernes de
 * 7:00 a. m. a 7:00 p. m. y sábados de 8:00 a. m. a 3:00 p. m.; nunca domingos ni festivos.
 * La usa la API (`messaging/contact-hours.ts`, con la hora local de la inmobiliaria) para los
 * recordatorios y avisos de citas.
 */

/** Minutos desde medianoche de cada día con franja (0=domingo … 6=sábado); sin entrada = cerrado. */
export const LAW_2300_WINDOWS: Readonly<Partial<Record<number, { from: number; to: number }>>> = {
  1: { from: 7 * 60, to: 19 * 60 },
  2: { from: 7 * 60, to: 19 * 60 },
  3: { from: 7 * 60, to: 19 * 60 },
  4: { from: 7 * 60, to: 19 * 60 },
  5: { from: 7 * 60, to: 19 * 60 },
  6: { from: 8 * 60, to: 15 * 60 },
}

/** Instante en hora LOCAL: fecha AAAA-MM-DD, día de la semana y minuto del día. */
export interface LocalInstant {
  ymd: string
  dayOfWeek: number
  minute: number
}

/** ¿Se puede escribir primero al cliente en ese instante local? (festivos de Colombia con `CO`). */
export function withinLaw2300(local: LocalInstant, country: string | null = 'CO'): boolean {
  const win = LAW_2300_WINDOWS[local.dayOfWeek]
  if (!win || local.minute < win.from || local.minute >= win.to) return false
  if ((country ?? 'CO').toUpperCase() === 'CO') {
    if (isColombianHoliday(local.ymd)) return false
  }
  return true
}
