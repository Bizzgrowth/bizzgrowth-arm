import { describe, expect, it } from 'vitest'
import {
  CANNOT_DEACTIVATE_SELF,
  CANNOT_DELETE_SELF,
  canActOnEscalation,
  canReassignEscalation,
  canRemoveTeamMember,
  canResolveEscalation,
  canSkipOwnerApproval,
  canTakeEscalation,
  ESCALATION_ALREADY_ASSIGNED,
  ESCALATION_INVALID_STATE_MESSAGES,
  ESCALATION_REASSIGN_FORBIDDEN,
  ESCALATION_RESOLVE_FORBIDDEN,
  ESCALATION_STATUSES,
  type EscalationStatus,
  escalationAssignDenial,
  escalationResolveDenial,
  escalationTransitionError,
  type RuleDenial,
  teamMemberRemovalDenial,
  type UserRole,
} from '../src'

/*
 * reglas por rol compartidas. La tabla reproduce EXACTAMENTE lo que responde la API hoy
 * (escalations/rules.ts + service/workflow.ts:72,119; appointments/service.ts:128;
 * users/service.ts CANNOT_MODIFY_SELF). Si la API cambia, cambia aquí y en un solo lugar.
 */

const ME = 'u-me'
const OTHER = 'u-otro'
const THIRD = 'u-tercero'
const ROLES: UserRole[] = ['admin', 'agent', 'read_only']
const esc = (status: EscalationStatus, assignedTo: string | null = null) => ({ status, assignedTo })
const forbidden = (message: string): RuleDenial => ({ code: 'FORBIDDEN', message })
const invalid = (message: string): RuleDenial => ({ code: 'INVALID_STATE', message })
const MANAGE = forbidden('Tu rol no puede gestionar escalaciones')

describe('máquina de estados de escalaciones (rules.ts de la API)', () => {
  const allowed: Record<string, EscalationStatus[]> = {
    assign: ['open', 'in_progress'],
    resolve: ['in_progress'],
    close: ['resolved'],
    reopen: ['resolved', 'closed'],
    update: ['open', 'in_progress', 'resolved'],
    note: ['open', 'in_progress', 'resolved', 'closed'],
  }
  for (const [action, ok] of Object.entries(allowed)) {
    for (const status of ESCALATION_STATUSES) {
      it(`${action} desde ${status}: ${ok.includes(status) ? 'sí' : '409'}`, () => {
        const a = action as keyof typeof ESCALATION_INVALID_STATE_MESSAGES
        expect(escalationTransitionError(a, status)).toBe(
          ok.includes(status) ? null : ESCALATION_INVALID_STATE_MESSAGES[a],
        )
      })
    }
  }
})

describe('asignar / reasignar (workflow.ts:72)', () => {
  // [rol, estado, asignado actual, destino, resultado]
  const cases: [UserRole, EscalationStatus, string | null, string, RuleDenial | null][] = [
    // Abierta: cualquiera que gestione la asigna a quien sea (también el asesor a otro).
    ['admin', 'open', null, ME, null],
    ['admin', 'open', null, OTHER, null],
    ['agent', 'open', null, ME, null],
    ['agent', 'open', null, OTHER, null],
    // Reabierta con asignado previo: la API no compara el destino en `open`.
    ['agent', 'open', OTHER, OTHER, null],
    // En gestión: solo admin reasigna, y no al mismo asignado.
    ['admin', 'in_progress', OTHER, ME, null],
    ['admin', 'in_progress', OTHER, THIRD, null],
    ['admin', 'in_progress', OTHER, OTHER, invalid(ESCALATION_ALREADY_ASSIGNED)],
    ['agent', 'in_progress', OTHER, ME, forbidden(ESCALATION_REASSIGN_FORBIDDEN)],
    ['agent', 'in_progress', ME, OTHER, forbidden(ESCALATION_REASSIGN_FORBIDDEN)],
    // El estado se revisa ANTES que el rol (lockFor).
    ['agent', 'resolved', ME, OTHER, invalid(ESCALATION_INVALID_STATE_MESSAGES.assign)],
    ['admin', 'closed', null, ME, invalid(ESCALATION_INVALID_STATE_MESSAGES.assign)],
    // Sin `escalations:manage`.
    ['read_only', 'open', null, ME, MANAGE],
  ]
  it.each(cases)('%s · %s (asignado %s) → %s', (role, status, assignedTo, target, expected) => {
    expect(escalationAssignDenial(role, esc(status, assignedTo), target)).toEqual(expected)
    expect(canReassignEscalation(role, esc(status, assignedTo), target)).toBe(expected === null)
  })

  it('tomar = asignársela a sí mismo', () => {
    expect(canTakeEscalation('agent', esc('open'), ME)).toBe(true)
    expect(canTakeEscalation('agent', esc('in_progress', OTHER), ME)).toBe(false)
    expect(canTakeEscalation('admin', esc('in_progress', OTHER), ME)).toBe(true)
    expect(canTakeEscalation('admin', esc('in_progress', ME), ME)).toBe(false)
    expect(canTakeEscalation('read_only', esc('open'), ME)).toBe(false)
  })
})

describe('resolver (workflow.ts:119)', () => {
  const cases: [UserRole, EscalationStatus, string | null, RuleDenial | null][] = [
    ['admin', 'in_progress', OTHER, null],
    ['admin', 'in_progress', ME, null],
    ['agent', 'in_progress', ME, null],
    ['agent', 'in_progress', OTHER, forbidden(ESCALATION_RESOLVE_FORBIDDEN)],
    ['agent', 'in_progress', null, forbidden(ESCALATION_RESOLVE_FORBIDDEN)],
    ['agent', 'open', ME, invalid(ESCALATION_INVALID_STATE_MESSAGES.resolve)],
    ['admin', 'resolved', ME, invalid(ESCALATION_INVALID_STATE_MESSAGES.resolve)],
    ['read_only', 'in_progress', ME, MANAGE],
  ]
  it.each(cases)('%s · %s (asignado %s) → %s', (role, status, assignedTo, expected) => {
    expect(escalationResolveDenial(role, esc(status, assignedTo), ME)).toEqual(expected)
    expect(canResolveEscalation(role, esc(status, assignedTo), ME)).toBe(expected === null)
  })
})

describe('cerrar, reabrir, editar y notas: permiso + estado, sin regla de rol', () => {
  it.each(ROLES)('%s', (role) => {
    const manage = role !== 'read_only'
    expect(canActOnEscalation(role, 'close', esc('resolved'))).toBe(manage)
    expect(canActOnEscalation(role, 'close', esc('in_progress'))).toBe(false)
    expect(canActOnEscalation(role, 'reopen', esc('closed'))).toBe(manage)
    expect(canActOnEscalation(role, 'update', esc('closed'))).toBe(false)
    expect(canActOnEscalation(role, 'update', esc('resolved'))).toBe(manage)
    // La API acepta notas también en una escalación cerrada.
    expect(canActOnEscalation(role, 'note', esc('closed'))).toBe(manage)
  })
})

describe('citas: omitir la aprobación del propietario (appointments/service.ts:128)', () => {
  it.each([
    ['admin', true],
    ['agent', false],
    ['read_only', false],
  ] as const)('%s → %s', (role, expected) => {
    expect(canSkipOwnerApproval(role)).toBe(expected)
  })
})

describe('equipo: nadie se desactiva ni se elimina a sí mismo (users/service.ts)', () => {
  it('admin sobre otro: sí; sobre sí mismo: CANNOT_MODIFY_SELF', () => {
    expect(canRemoveTeamMember('admin', ME, OTHER, 'deactivate')).toBe(true)
    expect(canRemoveTeamMember('admin', ME, OTHER, 'delete')).toBe(true)
    expect(teamMemberRemovalDenial('admin', ME, ME, 'deactivate')).toEqual({
      code: 'CANNOT_MODIFY_SELF',
      message: CANNOT_DEACTIVATE_SELF,
    })
    expect(teamMemberRemovalDenial('admin', ME, ME, 'delete')).toEqual({
      code: 'CANNOT_MODIFY_SELF',
      message: CANNOT_DELETE_SELF,
    })
  })

  it('sin `team:manage` nunca', () => {
    expect(canRemoveTeamMember('agent', ME, OTHER, 'delete')).toBe(false)
    expect(canRemoveTeamMember('read_only', ME, OTHER, 'deactivate')).toBe(false)
  })
})
