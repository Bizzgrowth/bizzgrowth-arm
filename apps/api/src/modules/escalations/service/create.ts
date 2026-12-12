import type {
  EscalationCreateInput,
  EscalationCreateResult,
  EscalationHistoryEntry,
  EscalationPriority,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import { PG, pgErrorOf } from '../../../db/ops/pg-error'
import { audit } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { publishEvent } from '../../../realtime/hub'
import { attachConversationImages } from '../../messaging/escalations'
import * as repo from '../repo'
import { maxPriority } from '../rules'
import {
  assertReferences,
  emitUpdated,
  historyEntry,
  loadDetail,
  NOT_FOUND,
  UNIQUE_OPEN,
} from './helpers'

/** Fusiona la nueva solicitud en la escalación abierta existente (deduplicación v1). */
async function mergeDuplicate(
  tx: Tx,
  scope: Scope,
  existing: repo.EscalationRow,
  input: EscalationCreateInput,
): Promise<EscalationCreateResult> {
  const current = existing.priority as EscalationPriority
  const next = maxPriority(current, input.priority)
  const entries: EscalationHistoryEntry[] = [
    historyEntry(scope, 'deduplicated', {
      note: input.reasonDetail ?? null,
      changes: { origin: 'manual', reporterName: input.reporterName ?? null },
    }),
  ]
  if (next !== current) {
    entries.push(historyEntry(scope, 'priority_raised', { changes: { from: current, to: next } }))
  }
  const row = await repo.update(tx, existing.id, { priority: next }, entries)
  if (!row) throw errors.notFound(NOT_FOUND)
  await audit(tx, scope, {
    action: 'escalation.deduplicated',
    entity: 'escalation',
    entityId: row.id,
    diff: { priority: { from: current, to: next } },
  })
  await emitDomainEvent(tx, scope.auth.tenant.id, 'escalation.created', {
    escalationId: row.id,
    deduplicated: true,
  })
  await emitUpdated(tx, scope, row)
  return { ...(await loadDetail(tx, row.id)), deduplicated: true }
}

async function createOrMerge(
  tx: Tx,
  scope: Scope,
  input: EscalationCreateInput,
): Promise<EscalationCreateResult> {
  const { lead } = await assertReferences(tx, input)
  if (input.leadId) {
    const existing = await repo.findOpenDuplicate(tx, input.leadId, input.reason)
    if (existing) return mergeDuplicate(tx, scope, existing, input)
  }
  const now = new Date()
  const history: EscalationHistoryEntry[] = [
    historyEntry(scope, 'created', { to_status: input.assignedTo ? 'in_progress' : 'open' }),
  ]
  if (input.assignedTo) {
    history.push(historyEntry(scope, 'assigned', { changes: { assignedTo: input.assignedTo } }))
  }
  const row = await repo.insert(tx, {
    tenantId: scope.auth.tenant.id,
    leadId: input.leadId ?? null,
    conversationId: input.conversationId ?? null,
    propertyId: input.propertyId ?? null,
    providerId: input.providerId ?? null,
    reason: input.reason,
    reasonDetail: input.reasonDetail ?? null,
    problemCategory: input.problemCategory ?? null,
    priority: input.priority,
    status: input.assignedTo ? 'in_progress' : 'open',
    origin: 'manual',
    reporterName: input.reporterName ?? lead?.name ?? null,
    assignedTo: input.assignedTo ?? null,
    assignedAt: input.assignedTo ? now : null,
    history,
  })
  if (input.conversationId) {
    const conv = await repo.markConversationEscalated(tx, input.conversationId)
    if (conv) {
      await publishEvent(tx, scope.auth.tenant.id, 'conversation.updated', {
        id: conv.id,
        leadId: conv.leadId,
        status: 'escalated',
        botPaused: conv.botPaused,
      })
      // E-1: las fotos que el cliente mandó por WhatsApp quedan adjuntas también aquí.
      await attachConversationImages(tx, scope.auth.tenant.id, row.id, conv.id, now)
    }
  }
  await audit(tx, scope, {
    action: 'escalation.created',
    entity: 'escalation',
    entityId: row.id,
    diff: { ticketNumber: row.ticketNumber, priority: row.priority, reason: row.reason },
  })
  await emitDomainEvent(tx, scope.auth.tenant.id, 'escalation.created', {
    escalationId: row.id,
    deduplicated: false,
  })
  if (row.assignedTo) {
    await emitDomainEvent(tx, scope.auth.tenant.id, 'escalation.assigned', {
      escalationId: row.id,
      assignedTo: row.assignedTo,
    })
  }
  await publishEvent(tx, scope.auth.tenant.id, 'escalation.created', {
    id: row.id,
    ticketNumber: row.ticketNumber,
    priority: row.priority as EscalationPriority,
    reason: row.reason.slice(0, 200),
    leadId: row.leadId,
  })
  return { ...(await loadDetail(tx, row.id)), deduplicated: false }
}

/**
 * Crea una escalación manual. Si otra petición concurrente gana la carrera del índice único
 * `idx_escalations_unique_open` (tenant, lead, motivo abiertos), se reintenta y se fusiona.
 */
export async function createEscalation(
  scope: Scope,
  input: EscalationCreateInput,
): Promise<EscalationCreateResult> {
  try {
    return await scope.db.run((tx) => createOrMerge(tx, scope, input))
  } catch (err) {
    const pg = pgErrorOf(err)
    if (pg?.code === PG.uniqueViolation && pg.constraint_name === UNIQUE_OPEN && input.leadId) {
      scope.log.info({ leadId: input.leadId }, 'escalación duplicada por carrera: se fusiona')
      return scope.db.run((tx) => createOrMerge(tx, scope, input))
    }
    throw err
  }
}
