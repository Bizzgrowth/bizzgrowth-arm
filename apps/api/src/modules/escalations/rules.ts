import type { EscalationPriority, EscalationStatus } from '@inmobiliaria/contracts'

/*
 * Reglas puras de escalaciones (sin BD): máquina de estados y prioridad.
 *   open ──assign──▶ in_progress ──resolve──▶ resolved ──close──▶ closed
 *     ▲                  │ (admin reasigna)        │                 │
 *     └──────────────── reopen ◀───────────────────┴─────────────────┘
 */

export type EscalationAction = 'assign' | 'resolve' | 'close' | 'reopen' | 'update' | 'note'

const ALLOWED_FROM: Record<EscalationAction, readonly EscalationStatus[]> = {
  assign: ['open', 'in_progress'],
  resolve: ['open', 'in_progress'],
  close: ['resolved'],
  reopen: ['resolved', 'closed'],
  update: ['open', 'in_progress', 'resolved'],
  note: ['open', 'in_progress', 'resolved', 'closed'],
}

const INVALID_MESSAGES: Record<EscalationAction, string> = {
  assign: 'Solo se pueden asignar escalaciones abiertas o en gestión',
  resolve: 'Solo se pueden resolver escalaciones abiertas o en gestión',
  close: 'Solo se pueden cerrar escalaciones resueltas',
  reopen: 'Solo se pueden reabrir escalaciones resueltas o cerradas',
  update: 'Una escalación cerrada no se puede editar',
  note: 'No se pueden agregar notas',
}

/** null si la acción es válida desde `status`; si no, el mensaje del 409 INVALID_STATE. */
export function transitionError(action: EscalationAction, status: string): string | null {
  return (ALLOWED_FROM[action] as readonly string[]).includes(status)
    ? null
    : INVALID_MESSAGES[action]
}

const PRIORITY_ORDER: Record<EscalationPriority, number> = { normal: 0, high: 1, critical: 2 }

/** La mayor de dos prioridades (la deduplicación nunca baja la prioridad). */
export function maxPriority(a: EscalationPriority, b: EscalationPriority): EscalationPriority {
  return PRIORITY_ORDER[b] > PRIORITY_ORDER[a] ? b : a
}
