import type { AppointmentCancelledBy } from '@inmobiliaria/contracts'

/*
 * Trazabilidad de la cancelación (ASISTENTE-CONFIGURABLE.md §7.3): quién canceló, cuándo y
 * si fue TARDÍA (faltaban menos horas que `late_cancel_hours` del nodo «Agendamiento», 24 por
 * defecto). La tardía del cliente o del propietario genera un aviso INTERNO (asesor y, según el
 * nodo Recordatorios, admin); nunca un mensaje al cliente por ese motivo. Responder NO al
 * recordatorio de 24 h no cuenta como tardía [S, pregunta 7].
 */

const HOUR = 3_600_000

export function isLateCancellation(scheduledAt: Date, now: Date, lateCancelHours: number): boolean {
  const left = scheduledAt.getTime() - now.getTime()
  return left > 0 && left < lateCancelHours * HOUR
}

export function cancellationFields(
  scheduledAt: Date,
  now: Date,
  by: AppointmentCancelledBy,
  lateCancelHours: number,
  opts: { neverLate?: boolean } = {},
) {
  return {
    cancelledBy: by,
    cancelledAt: now,
    cancelledLate:
      !opts.neverLate &&
      (by === 'client' || by === 'owner') &&
      isLateCancellation(scheduledAt, now, lateCancelHours),
  }
}

/** Origen del evento de dominio (`agent` = el equipo desde el panel) → columna `cancelled_by`. */
export function cancelledByOf(by: 'owner' | 'agent' | 'client' | 'system'): AppointmentCancelledBy {
  return by === 'agent' ? 'staff' : by
}
