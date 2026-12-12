import type {
  EscalationCreateInput,
  EscalationDetail,
  EscalationHistoryEntry,
  EscalationStatus,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import type { StorageService } from '../../../integrations/storage'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { publishEvent } from '../../../realtime/hub'
import { toDetail } from '../mappers'
import * as repo from '../repo'
import { type EscalationAction, transitionError } from '../rules'

// Ayudantes compartidos por las operaciones de escalaciones (historial, carga, bloqueo, SSE).

export interface EscalationsDeps {
  storage: StorageService
}

export const NOT_FOUND = 'Escalación'
export const UNIQUE_OPEN = 'idx_escalations_unique_open'

export function historyEntry(
  scope: Scope,
  action: EscalationHistoryEntry['action'],
  extra: Partial<EscalationHistoryEntry> = {},
): EscalationHistoryEntry {
  return {
    at: new Date().toISOString(),
    action,
    by: scope.auth.userId,
    by_name: scope.auth.fullName,
    ...extra,
  }
}

export async function loadDetail(tx: Tx, id: string): Promise<EscalationDetail> {
  const row = await repo.findListRow(tx, id)
  if (!row) throw errors.notFound(NOT_FOUND)
  return toDetail(row, await repo.detailRefs(tx, row))
}

/** Bloquea la fila y valida la transición (404 si no existe en el tenant, 409 si no aplica). */
export async function lockFor(tx: Tx, id: string, action: EscalationAction) {
  const row = await repo.findById(tx, id, true)
  if (!row) throw errors.notFound(NOT_FOUND)
  const err = transitionError(action, row.status)
  if (err) throw errors.invalidState(err)
  return row
}

export async function emitUpdated(tx: Tx, scope: Scope, row: repo.EscalationRow) {
  await publishEvent(tx, scope.auth.tenant.id, 'escalation.updated', {
    id: row.id,
    status: row.status as EscalationStatus,
    assignedTo: row.assignedTo,
  })
}

/** Las referencias deben existir en ESTE tenant (las FK aceptarían ids de otro tenant). */
export async function assertReferences(
  tx: Tx,
  input: Partial<
    Pick<
      EscalationCreateInput,
      'leadId' | 'conversationId' | 'propertyId' | 'providerId' | 'assignedTo'
    >
  >,
) {
  const invalid = (path: string, message: string) =>
    errors.validation(message, [{ path: [path], message }])
  let lead: Awaited<ReturnType<typeof repo.leadById>> = null
  if (input.leadId) {
    lead = await repo.leadById(tx, input.leadId)
    if (!lead) throw invalid('leadId', 'Lead no encontrado')
  }
  if (input.conversationId) {
    const conv = await repo.conversationById(tx, input.conversationId)
    if (!conv) throw invalid('conversationId', 'Conversación no encontrada')
    if (input.leadId && conv.leadId !== input.leadId) {
      throw invalid('conversationId', 'La conversación no pertenece al lead')
    }
  }
  if (input.propertyId && !(await repo.propertyExists(tx, input.propertyId))) {
    throw invalid('propertyId', 'Propiedad no encontrada')
  }
  if (input.providerId && !(await repo.ownerExists(tx, input.providerId))) {
    throw invalid('providerId', 'Propietario no encontrado')
  }
  if (input.assignedTo && !(await repo.activeAdvisor(tx, input.assignedTo))) {
    throw invalid('assignedTo', 'Debe ser un administrador o agente activo')
  }
  return { lead }
}
