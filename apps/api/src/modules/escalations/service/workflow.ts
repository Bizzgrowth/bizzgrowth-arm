import type {
  EscalationAssignInput,
  EscalationCloseInput,
  EscalationDetail,
  EscalationNoteInput,
  EscalationResolveInput,
  EscalationStatus,
  EscalationUpdateInput,
} from '@inmobiliaria/contracts'
import { PG, pgErrorOf } from '../../../db/ops/pg-error'
import { audit } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { publishEvent } from '../../../realtime/hub'
import * as repo from '../repo'
import {
  assertReferences,
  emitUpdated,
  historyEntry,
  loadDetail,
  lockFor,
  NOT_FOUND,
  UNIQUE_OPEN,
} from './helpers'

// Ciclo de vida de una escalación: editar, asignar, resolver, cerrar, reabrir y notas.

export async function updateEscalation(
  scope: Scope,
  id: string,
  input: EscalationUpdateInput,
): Promise<EscalationDetail> {
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, 'update')
    await assertReferences(tx, { propertyId: input.propertyId, providerId: input.providerId })
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    const values: Record<string, unknown> = {}
    const keys = Object.keys(input) as (keyof EscalationUpdateInput)[]
    for (const k of keys) {
      const to = input[k] ?? null
      const from = before[k] ?? null
      if (from !== to) {
        changes[k] = { from, to }
        values[k] = to
      }
    }
    if (Object.keys(changes).length === 0) return loadDetail(tx, id)
    const row = await repo.update(tx, id, values as Partial<repo.EscalationInsert>, [
      historyEntry(scope, 'updated', { changes }),
    ])
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'escalation.updated',
      entity: 'escalation',
      entityId: id,
      diff: changes,
    })
    await emitUpdated(tx, scope, row)
    return loadDetail(tx, id)
  })
}

export async function assignEscalation(
  scope: Scope,
  id: string,
  input: EscalationAssignInput,
): Promise<EscalationDetail> {
  const target = input.userId ?? scope.auth.userId
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, 'assign')
    if (before.status === 'in_progress' && scope.auth.role !== 'admin') {
      throw errors.forbidden('Solo un administrador puede reasignar una escalación en gestión')
    }
    if (before.status === 'in_progress' && before.assignedTo === target) {
      throw errors.invalidState('La escalación ya está asignada a ese usuario')
    }
    const user = await repo.activeAdvisor(tx, target)
    if (!user) {
      throw errors.validation('Debe ser un administrador o agente activo', [
        { path: ['userId'], message: 'Usuario no asignable' },
      ])
    }
    const row = await repo.update(
      tx,
      id,
      { status: 'in_progress', assignedTo: target, assignedAt: new Date() },
      [
        historyEntry(scope, 'assigned', {
          from_status: before.status as EscalationStatus,
          to_status: 'in_progress',
          changes: { assignedTo: { from: before.assignedTo, to: target }, assignee: user.fullName },
        }),
      ],
    )
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'escalation.assigned',
      entity: 'escalation',
      entityId: id,
      diff: { assignedTo: { from: before.assignedTo, to: target }, status: before.status },
    })
    await emitDomainEvent(tx, scope.auth.tenant.id, 'escalation.assigned', {
      escalationId: id,
      assignedTo: target,
    })
    await emitUpdated(tx, scope, row)
    return loadDetail(tx, id)
  })
}

export async function resolveEscalation(
  scope: Scope,
  id: string,
  input: EscalationResolveInput,
): Promise<EscalationDetail> {
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, 'resolve')
    // una escalación sin asignar (abierta) la puede resolver quien gestiona escalaciones;
    // una en gestión, solo el asignado o un administrador.
    if (
      scope.auth.role !== 'admin' &&
      before.assignedTo !== null &&
      before.assignedTo !== scope.auth.userId
    ) {
      throw errors.forbidden('Solo el asignado o un administrador puede resolver la escalación')
    }
    const notes = input.resolutionNotes?.trim() || null
    const row = await repo.update(
      tx,
      id,
      {
        status: 'resolved',
        resolvedAt: new Date(),
        resolutionNotes: notes,
        ...(before.assignedTo === null
          ? { assignedTo: scope.auth.userId, assignedAt: new Date() }
          : {}),
      },
      [
        historyEntry(scope, 'resolved', {
          from_status: before.status as 'open' | 'in_progress',
          to_status: 'resolved',
          note: notes,
          changes: input.unpauseBot ? { unpauseBot: true } : undefined,
        }),
      ],
    )
    if (!row) throw errors.notFound(NOT_FOUND)
    let unpaused = false
    const refs = await repo.detailRefs(tx, row)
    if (refs.conversation) {
      // resolver quita el estado «escalado» del chat (si no queda otra escalación de
      // traspaso abierta); reactivar el Empleado IA es opcional (`unpauseBot`).
      const conv = input.unpauseBot
        ? await repo.unpauseConversation(tx, refs.conversation.id)
        : await repo.clearEscalatedStatus(tx, refs.conversation.id, row.id)
      unpaused = Boolean(input.unpauseBot && conv)
      if (conv) {
        await publishEvent(tx, scope.auth.tenant.id, 'conversation.updated', {
          id: conv.id,
          leadId: conv.leadId,
          status: conv.status as 'active' | 'escalated' | 'closed',
          botPaused: conv.botPaused,
        })
      }
    }
    await audit(tx, scope, {
      action: 'escalation.resolved',
      entity: 'escalation',
      entityId: id,
      diff: { unpauseBot: unpaused },
    })
    await emitDomainEvent(tx, scope.auth.tenant.id, 'escalation.resolved', {
      escalationId: id,
      unpauseBot: unpaused,
    })
    await emitUpdated(tx, scope, row)
    return loadDetail(tx, id)
  })
}

export async function closeEscalation(
  scope: Scope,
  id: string,
  input: EscalationCloseInput,
): Promise<EscalationDetail> {
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, 'close')
    const notes = before.resolutionNotes
      ? `${before.resolutionNotes}\n\nCierre: ${input.resolutionNotes}`
      : input.resolutionNotes
    const row = await repo.update(
      tx,
      id,
      { status: 'closed', closedAt: new Date(), resolutionNotes: notes },
      [
        historyEntry(scope, 'closed', {
          from_status: 'resolved',
          to_status: 'closed',
          note: input.resolutionNotes,
        }),
      ],
    )
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, { action: 'escalation.closed', entity: 'escalation', entityId: id })
    await emitUpdated(tx, scope, row)
    return loadDetail(tx, id)
  })
}

export async function reopenEscalation(
  scope: Scope,
  id: string,
  input: EscalationNoteInput,
): Promise<EscalationDetail> {
  try {
    return await scope.db.run(async (tx) => {
      const before = await lockFor(tx, id, 'reopen')
      const row = await repo.update(
        tx,
        id,
        {
          status: 'open',
          assignedTo: null,
          assignedAt: null,
          resolvedAt: null,
          closedAt: null,
        },
        [
          historyEntry(scope, 'reopened', {
            from_status: before.status as EscalationStatus,
            to_status: 'open',
            note: input.note,
          }),
        ],
      )
      if (!row) throw errors.notFound(NOT_FOUND)
      await audit(tx, scope, {
        action: 'escalation.reopened',
        entity: 'escalation',
        entityId: id,
        diff: { from: before.status },
      })
      await emitUpdated(tx, scope, row)
      return loadDetail(tx, id)
    })
  } catch (err) {
    const pg = pgErrorOf(err)
    if (pg?.code === PG.uniqueViolation && pg.constraint_name === UNIQUE_OPEN) {
      throw errors.conflict(
        'Ya existe una escalación abierta con el mismo motivo para este lead. Gestiona esa.',
      )
    }
    throw err
  }
}

export async function addNote(
  scope: Scope,
  id: string,
  input: EscalationNoteInput,
): Promise<EscalationDetail> {
  return scope.db.run(async (tx) => {
    await lockFor(tx, id, 'note')
    const row = await repo.update(tx, id, {}, [historyEntry(scope, 'note', { note: input.note })])
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, { action: 'escalation.note_added', entity: 'escalation', entityId: id })
    await emitUpdated(tx, scope, row)
    return loadDetail(tx, id)
  })
}
