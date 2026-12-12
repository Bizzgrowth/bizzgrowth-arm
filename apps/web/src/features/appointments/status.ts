import type { AppointmentStatus } from '@inmobiliaria/contracts'
import { APPOINTMENT_STATUS_LABELS } from '@/lib/labels'

/*
 * Máquina de estados de las citas (según el contrato de la API):
 *   confirm   scheduled | pending_approval → confirmed
 *   complete  scheduled | confirmed        → completed (las notas se agregan)
 *   no_show   scheduled | confirmed        → no_show
 *   cancel    cualquier estado no final    → cancelled
 *   approval  pending_approval             → scheduled (aprueba) | cancelled (rechaza)
 * Estados finales: completed, cancelled, no_show.
 */

export type AppointmentAction = 'confirm' | 'complete' | 'no_show' | 'cancel' | 'approval' | 'edit'

/** Alias de la fuente única (`@/lib/labels`). */
export const STATUS_LABELS = APPOINTMENT_STATUS_LABELS

export type StatusTone = 'soft' | 'success' | 'secondary' | 'destructive' | 'warning' | 'gold'

export const STATUS_TONE: Record<AppointmentStatus, StatusTone> = {
  scheduled: 'soft',
  confirmed: 'success',
  completed: 'secondary',
  cancelled: 'destructive',
  no_show: 'warning',
  pending_approval: 'gold',
  escalated: 'destructive',
}

/** Color del punto/borde en el calendario. */
export const STATUS_DOT: Record<AppointmentStatus, string> = {
  scheduled: 'bg-primary',
  confirmed: 'bg-success',
  completed: 'bg-muted-foreground',
  cancelled: 'bg-destructive',
  no_show: 'bg-warning',
  pending_approval: 'bg-gold',
  escalated: 'bg-destructive',
}

export const FINAL_STATUSES: readonly AppointmentStatus[] = ['completed', 'cancelled', 'no_show']

export const isFinal = (s: AppointmentStatus) => FINAL_STATUSES.includes(s)

const RULES: Record<Exclude<AppointmentAction, 'edit' | 'cancel'>, readonly AppointmentStatus[]> = {
  confirm: ['scheduled', 'pending_approval'],
  complete: ['scheduled', 'confirmed'],
  no_show: ['scheduled', 'confirmed'],
  approval: ['pending_approval'],
}

/** Acciones válidas para el estado actual (sin considerar permisos). */
export function actionsFor(status: AppointmentStatus): AppointmentAction[] {
  const out: AppointmentAction[] = []
  for (const [action, from] of Object.entries(RULES) as [
    AppointmentAction,
    readonly AppointmentStatus[],
  ][]) {
    if (from.includes(status)) out.push(action)
  }
  if (!isFinal(status)) out.push('cancel', 'edit')
  return out
}

/** Estado resultante de una acción (para la actualización optimista). */
export function nextStatus(
  action: Exclude<AppointmentAction, 'edit'>,
  decision?: 'approve' | 'reject',
): AppointmentStatus {
  switch (action) {
    case 'confirm':
      return 'confirmed'
    case 'complete':
      return 'completed'
    case 'no_show':
      return 'no_show'
    case 'cancel':
      return 'cancelled'
    case 'approval':
      return decision === 'reject' ? 'cancelled' : 'scheduled'
  }
}

/** Estados "abiertos": la visita aún espera su resultado (realizada / no asistió). */
export const OPEN_STATUSES: readonly AppointmentStatus[] = ['scheduled', 'confirmed']

/** La visita ya terminó y nadie registró qué pasó (sigue agendada o confirmada). */
export function needsOutcome(
  a: { status: AppointmentStatus; scheduledAt: string; durationMinutes: number },
  now = Date.now(),
): boolean {
  return (
    OPEN_STATUSES.includes(a.status) && Date.parse(a.scheduledAt) + a.durationMinutes * 60_000 < now
  )
}
