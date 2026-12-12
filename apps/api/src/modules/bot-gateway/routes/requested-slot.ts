import type { FreeSlot, SlotRejectionReason } from '@inmobiliaria/contracts'
import { type Agenda, decideSlot, SLOT_REJECTION_MESSAGES } from '../../appointments/agenda'
import { isoInZone, slotLabel, zonedDate } from '../../appointments/slot-time'

/*
 * Verificación de una hora pedida: «¿hay cupo el miércoles a las 10?». Antes
 * `consultar_disponibilidad` solo devolvía una MUESTRA de cupos y el prompt decía «ofrece SOLO
 * esos»: una hora libre que no salió en la muestra se daba por ocupada. Ahora se verifica ESA
 * hora con `decideSlot`, el mismo cálculo con que `create-appointment` acepta o rechaza la cita:
 * lo que aquí sale libre, al agendarlo entra (salvo que otra persona lo tome entre medias, y
 * entonces `create-appointment` responde con alternativas como siempre).
 */

const HAS_ZONE = /(Z|[+-]\d{2}:\d{2})$/

/** La hora pedida (`schemas.requestedAt`); sin zona se entiende en la de la inmobiliaria. */
export function requestedInstant(at: string, timezone: string): Date {
  if (HAS_ZONE.test(at)) return new Date(at)
  const minute = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16))
  return zonedDate(at.slice(0, 10), minute, timezone)
}

export interface RequestedSlot {
  start: string
  label: string
  available: boolean
  reason?: SlotRejectionReason
  message?: string
  alternatives?: FreeSlot[]
}

/** ¿Sirve la hora pedida? Si no, el motivo en lenguaje simple y alternativas cercanas reales. */
export function checkRequested(agenda: Agenda, at: string): RequestedSlot {
  const when = requestedInstant(at, agenda.timezone)
  const base = { start: isoInZone(when, agenda.timezone), label: slotLabel(when, agenda.timezone) }
  const decision = decideSlot(agenda, when)
  if (decision.ok) return { ...base, available: true }
  return {
    ...base,
    available: false,
    reason: decision.reason,
    message: SLOT_REJECTION_MESSAGES[decision.reason],
    alternatives: decision.alternatives,
  }
}
