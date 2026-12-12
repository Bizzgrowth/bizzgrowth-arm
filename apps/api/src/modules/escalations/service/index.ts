import {
  type EscalationDetail,
  type EscalationListItem,
  type EscalationListQuery,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import type { Scope } from '../../../lib/scope'
import { toListItem } from '../mappers'
import * as repo from '../repo'
import { loadDetail } from './helpers'

export { deleteAttachment, listAttachments, uploadAttachment } from './attachments'
export { createEscalation } from './create'
export type { EscalationsDeps } from './helpers'
export {
  addNote,
  assignEscalation,
  closeEscalation,
  reopenEscalation,
  resolveEscalation,
  updateEscalation,
} from './workflow'

/*
 * Escalaciones a humano. Cada operación: UNA transacción con RLS, historial (`history`),
 * auditoría, evento de dominio (outbox, para notificaciones) y evento SSE (lista en vivo).
 * Los archivos (E-1) se suben/borran FUERA de la transacción.
 */

export async function listEscalations(
  scope: Scope,
  q: EscalationListQuery,
): Promise<Paginated<EscalationListItem>> {
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q, scope.auth.userId))
  return paginated(rows.map(toListItem), total, q)
}

export async function getEscalation(scope: Scope, id: string): Promise<EscalationDetail> {
  return scope.db.read((tx) => loadDetail(tx, id))
}
