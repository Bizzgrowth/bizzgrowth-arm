import type { EscalationStatus, UserRole } from './enums'
import { roleHasPermission } from './permissions'

/*
 * REGLAS POR ROL compartidas API ⇄ panel. Funciones puras: la API las usa para decidir
 * (403/409) y el panel para mostrar u ocultar la acción, así no divergen. La FUENTE DE VERDAD es
 * el comportamiento de la API (auditoría de la matriz de permisos):
 *  - escalaciones: `apps/api/src/modules/escalations/rules.ts` (máquina de estados) y
 *    `service/workflow.ts:72` (reasignar en gestión: solo admin) y `:119` (resolver: el asignado
 *    o un admin);
 *  - citas: `apps/api/src/modules/appointments/service.ts:128` (omitir la aprobación del
 *    propietario: solo admin);
 *  - equipo: `apps/api/src/modules/users/service.ts` (nadie se desactiva ni se elimina a sí
 *    mismo: 400 CANNOT_MODIFY_SELF).
 * El permiso de la ruta (`route-policies.ts`) se evalúa ANTES en la API; aquí se incluye para que
 * el panel tenga una sola pregunta ("¿muestro el botón?").
 */

/** Motivo por el que la API rechaza la acción (mismo código y mensaje que responde). */
export interface RuleDenial {
  code: 'FORBIDDEN' | 'INVALID_STATE' | 'CANNOT_MODIFY_SELF'
  message: string
}

// ---------------------------------------------------------------------------------------------
// Escalaciones
//   open ──assign──▶ in_progress ──resolve──▶ resolved ──close──▶ closed
//     ▲                  │ (admin reasigna)        │                 │
//     └──────────────── reopen ◀───────────────────┴─────────────────┘
// ---------------------------------------------------------------------------------------------

export type EscalationAction = 'assign' | 'resolve' | 'close' | 'reopen' | 'update' | 'note'

/** Estados desde los que la API permite cada acción (si no, 409 INVALID_STATE). */
export const ESCALATION_ALLOWED_FROM: Readonly<
  Record<EscalationAction, readonly EscalationStatus[]>
> = {
  assign: ['open', 'in_progress'],
  resolve: ['in_progress'],
  close: ['resolved'],
  reopen: ['resolved', 'closed'],
  update: ['open', 'in_progress', 'resolved'],
  note: ['open', 'in_progress', 'resolved', 'closed'],
}

export const ESCALATION_INVALID_STATE_MESSAGES: Readonly<Record<EscalationAction, string>> = {
  assign: 'Solo se pueden asignar escalaciones abiertas o en gestión',
  resolve: 'Solo se pueden resolver escalaciones en gestión (asígnala primero)',
  close: 'Solo se pueden cerrar escalaciones resueltas',
  reopen: 'Solo se pueden reabrir escalaciones resueltas o cerradas',
  update: 'Una escalación cerrada no se puede editar',
  note: 'No se pueden agregar notas',
}

export const ESCALATION_REASSIGN_FORBIDDEN =
  'Solo un administrador puede reasignar una escalación en gestión'
export const ESCALATION_ALREADY_ASSIGNED = 'La escalación ya está asignada a ese usuario'
export const ESCALATION_RESOLVE_FORBIDDEN =
  'Solo el asignado o un administrador puede resolver la escalación'

/** Lo que las reglas necesitan de una escalación (detalle, fila de la lista o fila de la BD). */
export interface EscalationRuleTarget {
  status: EscalationStatus | string
  assignedTo: string | null
}

/** null si la acción es válida desde `status`; si no, el mensaje del 409 INVALID_STATE. */
export function escalationTransitionError(action: EscalationAction, status: string): string | null {
  return (ESCALATION_ALLOWED_FROM[action] as readonly string[]).includes(status)
    ? null
    : ESCALATION_INVALID_STATE_MESSAGES[action]
}

const MANAGE_FORBIDDEN: RuleDenial = {
  code: 'FORBIDDEN',
  message: 'Tu rol no puede gestionar escalaciones',
}

function transitionDenial(action: EscalationAction, status: string): RuleDenial | null {
  const message = escalationTransitionError(action, status)
  return message ? { code: 'INVALID_STATE', message } : null
}

/**
 * `POST /v1/escalations/:id/assign` con destino `targetUserId` (sin `userId` en el cuerpo, el
 * destino es quien la toma). Mismo orden que la API: estado → rol (en gestión solo un admin
 * reasigna) → ya asignada a ese usuario. En `open` cualquiera que gestione puede asignarla a
 * cualquiera. (Que el destino sea un asesor activo lo comprueba la API contra la BD.)
 */
export function escalationAssignDenial(
  role: UserRole,
  escalation: EscalationRuleTarget,
  targetUserId: string,
): RuleDenial | null {
  if (!roleHasPermission(role, 'escalations:manage')) return MANAGE_FORBIDDEN
  const state = transitionDenial('assign', escalation.status)
  if (state) return state
  if (escalation.status === 'in_progress' && role !== 'admin') {
    return { code: 'FORBIDDEN', message: ESCALATION_REASSIGN_FORBIDDEN }
  }
  if (escalation.status === 'in_progress' && escalation.assignedTo === targetUserId) {
    return { code: 'INVALID_STATE', message: ESCALATION_ALREADY_ASSIGNED }
  }
  return null
}

/** ¿Puede asignar (o reasignar) la escalación a `targetUserId`? */
export function canReassignEscalation(
  role: UserRole,
  escalation: EscalationRuleTarget,
  targetUserId: string,
): boolean {
  return escalationAssignDenial(role, escalation, targetUserId) === null
}

/** ¿Puede tomarla para sí ("Tomar escalación")? = asignársela a sí mismo. */
export function canTakeEscalation(
  role: UserRole,
  escalation: EscalationRuleTarget,
  userId: string,
): boolean {
  return canReassignEscalation(role, escalation, userId)
}

/**
 * `POST /v1/escalations/:id/resolve`: solo en gestión (estado primero, como la API) y solo el
 * asignado o un administrador.
 */
export function escalationResolveDenial(
  role: UserRole,
  escalation: EscalationRuleTarget,
  userId: string,
): RuleDenial | null {
  if (!roleHasPermission(role, 'escalations:manage')) return MANAGE_FORBIDDEN
  const state = transitionDenial('resolve', escalation.status)
  if (state) return state
  if (role !== 'admin' && escalation.assignedTo !== userId) {
    return { code: 'FORBIDDEN', message: ESCALATION_RESOLVE_FORBIDDEN }
  }
  return null
}

export function canResolveEscalation(
  role: UserRole,
  escalation: EscalationRuleTarget,
  userId: string,
): boolean {
  return escalationResolveDenial(role, escalation, userId) === null
}

/**
 * Acciones sin regla de rol propia (solo permiso + estado): cerrar, reabrir, editar
 * (prioridad, propiedad…) y agregar notas.
 */
export function canActOnEscalation(
  role: UserRole,
  action: Exclude<EscalationAction, 'assign' | 'resolve'>,
  escalation: Pick<EscalationRuleTarget, 'status'>,
): boolean {
  return (
    roleHasPermission(role, 'escalations:manage') &&
    escalationTransitionError(action, escalation.status) === null
  )
}

// ---------------------------------------------------------------------------------------------
// Citas
// ---------------------------------------------------------------------------------------------

export const SKIP_OWNER_APPROVAL_FORBIDDEN =
  'Solo un administrador puede omitir la aprobación del propietario'

/** `skipOwnerApproval: true` al crear una cita: solo un administrador (si no, 403). */
export function canSkipOwnerApproval(role: UserRole): boolean {
  return role === 'admin'
}

// ---------------------------------------------------------------------------------------------
// Equipo
// ---------------------------------------------------------------------------------------------

export const CANNOT_DEACTIVATE_SELF = 'No puedes desactivarte a ti mismo'
export const CANNOT_DELETE_SELF = 'No puedes eliminarte a ti mismo'

/**
 * Desactivar (`POST /v1/users/:id/deactivate`) o eliminar (`DELETE /v1/users/:id`) a un
 * usuario: requiere `team:manage` y no a sí mismo (400 CANNOT_MODIFY_SELF). Que no sea el último
 * administrador activo (409 LAST_ADMIN) lo comprueba la API contra la BD.
 */
export function teamMemberRemovalDenial(
  role: UserRole,
  actorUserId: string,
  targetUserId: string,
  action: 'deactivate' | 'delete',
): RuleDenial | null {
  if (!roleHasPermission(role, 'team:manage')) {
    return { code: 'FORBIDDEN', message: 'Tu rol no puede administrar el equipo' }
  }
  if (actorUserId === targetUserId) {
    return {
      code: 'CANNOT_MODIFY_SELF',
      message: action === 'deactivate' ? CANNOT_DEACTIVATE_SELF : CANNOT_DELETE_SELF,
    }
  }
  return null
}

export function canRemoveTeamMember(
  role: UserRole,
  actorUserId: string,
  targetUserId: string,
  action: 'deactivate' | 'delete',
): boolean {
  return teamMemberRemovalDenial(role, actorUserId, targetUserId, action) === null
}
