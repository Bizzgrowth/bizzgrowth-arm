import { withinLaw2300 } from '@inmobiliaria/contracts'
import { localSlot } from '../appointments/slot-time'

/*
 * Franja para mensajes PROACTIVOS al cliente (Ley 2300 de 2023, art. 3): lunes a viernes de
 * 7:00 a. m. a 7:00 p. m. y sábados de 8:00 a. m. a 3:00 p. m.; nunca domingos ni festivos.
 * Hora local de la inmobiliaria (`settings.timezone`); festivos de Colombia (`country = CO`, de
 * `contracts/business-days.ts`: una sola fuente para la API, la web y la IA). La tabla de la franja
 * vive en `contracts/contact-hours.ts`.
 * Portado de la rama `rescate/windows-` para los avisos de citas.
 *
 * A qué aplica (ASISTENTE-CONFIGURABLE.md §8):
 *  - RESPUESTAS a lo que el cliente escribe: no aplica (lo inicia el cliente; responder es
 *    atenderlo), tampoco la confirmación de agendar/reprogramar/cancelar dentro del chat.
 *  - RECORDATORIOS de una visita que el cliente pidió (24 h / 1 h) y avisos de cambios hechos por
 *    el equipo o el propietario: son de servicio, pero por decisión del usuario solo
 *    salen dentro de la franja.
 *  - Automatizaciones hacia clientes: usan esta franja y las
 *    compuertas de `client-automations/gates.ts` (excluidos/revocados, equipo, spam, chat tomado).
 *    Campañas masivas: no existen; si se crean, también la autorización del canal (art. 2).
 *  - inventario completo de fuentes proactivas y su guardián en RECORDATORIOS-MATRIZ.md §8;
 *    la baja («no contactar») vive en `no-contact.ts`.
 */

export interface ContactHoursOptions {
  timeZone: string
  country?: string | null
}

/** ¿Se puede enviar en este instante un mensaje proactivo al cliente? (Ley 2300 de 2023) */
export function withinContactHours(at: Date, opts: ContactHoursOptions): boolean {
  let local: ReturnType<typeof localSlot>
  try {
    local = localSlot(at, opts.timeZone)
  } catch {
    local = localSlot(at, 'America/Bogota')
  }
  return withinLaw2300(local, opts.country ?? 'CO')
}

const MIN = 60_000

/**
 * Último instante PERMITIDO dentro de [from, to] (pasos de 1 minuto hacia atrás, saltando
 * bloques cerrados de 30 min para no recorrer minuto a minuto una noche entera). null = ninguno.
 */
export function latestAllowed(from: Date, to: Date, opts: ContactHoursOptions): Date | null {
  let t = Math.floor(to.getTime() / MIN) * MIN
  const start = from.getTime()
  while (t >= start) {
    if (withinContactHours(new Date(t), opts)) return new Date(t)
    t -= withinContactHours(new Date(t - 30 * MIN), opts) ? MIN : 30 * MIN
  }
  return null
}

/** Primer instante PERMITIDO dentro de [from, to] (mismo paso que `latestAllowed`). null = ninguno. */
export function earliestAllowed(from: Date, to: Date, opts: ContactHoursOptions): Date | null {
  let t = Math.ceil(from.getTime() / MIN) * MIN
  const end = to.getTime()
  while (t <= end) {
    if (withinContactHours(new Date(t), opts)) return new Date(t)
    t += withinContactHours(new Date(t + 30 * MIN), opts) ? MIN : 30 * MIN
  }
  return null
}

/** Lo más largo sin franja: Semana Santa (jueves y viernes festivos) con el domingo y las noches. */
const MAX_CLOSED_SPAN_MS = 10 * 24 * 60 * MIN

/**
 * Siguiente instante permitido desde `from` (el mismo `from` si ya lo es): a esa hora se
 * REPROGRAMA un mensaje proactivo que no cabe ahora (no se descarta). Siempre hay uno en 10 días.
 */
export function nextContactTime(from: Date, opts: ContactHoursOptions): Date {
  return (
    earliestAllowed(from, new Date(from.getTime() + MAX_CLOSED_SPAN_MS), opts) ??
    new Date(from.getTime() + MAX_CLOSED_SPAN_MS)
  )
}
