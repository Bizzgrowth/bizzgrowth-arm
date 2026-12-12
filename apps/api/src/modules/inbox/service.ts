import {
  type Conversation,
  type ConversationReadResult,
  INBOX_MAX_PINNED,
  type InboxCounts,
  type InboxCountsQuery,
  type InboxItem,
  type InboxPage,
  type InboxQuery,
  type TakeConversationInput,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { conversationRoute } from '../messaging/conversation-route'
import { latestOfContact } from './contact-thread'
import { type MapContext, toInboxItem } from './mappers'
import { releasedFromSpam } from './not-spam'
import * as repo from './repo'
import { visibilityFor } from './visibility'

/*
 * Bandeja de conversaciones (CANALES-Y-BANDEJA.md §6). Tomar = "la atiendo yo": pausa el
 * asistente con motivo `taken` (sin reanudación automática); soltar = "devolver al asistente".
 * Tomar una ajena solo lo hace un admin con `force`; soltar una ajena, solo un admin.
 */

const NOT_FOUND = 'Conversación'

async function mapContext(tx: Tx, scope: Scope, now: Date): Promise<MapContext> {
  const fallback = await conversationRoute(tx, { lastInboundChannelId: null })
  return {
    role: scope.auth.role,
    now,
    fallback: fallback
      ? { numberId: fallback.numberId, provider: fallback.active?.provider ?? null }
      : null,
  }
}

export const filtersOf = (scope: Scope): repo.ListFilters => ({
  me: scope.auth.userId,
  visibility: visibilityFor(scope),
})

export async function listInbox(scope: Scope, q: InboxQuery, now: Date): Promise<InboxPage> {
  const after = q.cursor ? repo.decodeCursor(q.cursor) : null
  if (q.cursor && !after) {
    throw errors.validation('Cursor inválido', [{ path: ['cursor'], message: 'Cursor inválido' }])
  }
  return scope.db.read(async (tx) => {
    // los fijados van arriba y aparte (máx. 3, solo en la primera página); los archivados
    // se ven solo con su filtro y ahí no hay fijados.
    const split = q.archived !== 'true'
    const f = filtersOf(scope)
    const rows = await repo.listInbox(tx, q, split ? { ...f, pinned: 'exclude' } : f, after)
    const pinned =
      split && !after
        ? await repo.listInbox(
            tx,
            { ...q, limit: INBOX_MAX_PINNED },
            { ...f, pinned: 'only' },
            null,
          )
        : []
    const page = rows.slice(0, q.limit)
    const ctx = await mapContext(tx, scope, now)
    const last = page.at(-1)
    return {
      items: page.map((r) => toInboxItem(r, ctx)),
      nextCursor: rows.length > q.limit && last ? repo.encodeCursor(last) : null,
      pinned: pinned.slice(0, INBOX_MAX_PINNED).map((r) => toInboxItem(r, ctx)),
    }
  })
}

export async function inboxCounts(scope: Scope, q: InboxCountsQuery): Promise<InboxCounts> {
  return scope.db.read((tx) => repo.inboxCounts(tx, q, filtersOf(scope)))
}

export async function itemIn(tx: Tx, scope: Scope, id: string, now: Date): Promise<InboxItem> {
  const row = await repo.inboxRow(tx, id, filtersOf(scope))
  if (!row) throw errors.notFound(NOT_FOUND)
  return toInboxItem(row, await mapContext(tx, scope, now))
}

/**
 * Una fila. si `id` es una conversación ANTERIOR del contacto, devuelve la fila del contacto
 * (su conversación más reciente): enlaces viejos y el tiempo real abren el chat vigente.
 */
export function getInboxItem(scope: Scope, id: string, now: Date): Promise<InboxItem> {
  return scope.db.read(async (tx) => itemIn(tx, scope, (await latestOfContact(tx, id)) ?? id, now))
}

export async function markRead(scope: Scope, id: string): Promise<ConversationReadResult> {
  return scope.db.run(async (tx) => {
    // Visible para el usuario (misma regla que la lista): si no, el 404 genérico.
    await itemIn(tx, scope, id, new Date())
    const at = await repo.upsertRead(tx, {
      userId: scope.auth.userId,
      conversationId: id,
      tenantId: scope.auth.tenant.id,
      at: sql`(select greatest(now(), coalesce(c.last_message_at, now()))
        from ${conversations} c where c.id = ${id}::uuid)`,
    })
    return { conversationId: id, lastReadAt: at.toISOString() }
  })
}

export async function publishTaken(tx: Tx, scope: Scope, c: typeof conversations.$inferSelect) {
  await publishEvent(tx, scope.auth.tenant.id, 'conversation.updated', {
    id: c.id,
    leadId: c.leadId,
    status: c.status as Conversation['status'],
    botPaused: c.botPaused,
    takenBy: c.takenBy,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
  })
}

export async function takeConversation(
  scope: Scope,
  id: string,
  input: TakeConversationInput,
  now: Date,
): Promise<InboxItem> {
  const me = scope.auth.userId
  return scope.db.run(async (tx) => {
    await itemIn(tx, scope, id, now)
    const before = await repo.lockConversation(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    if (before.status === 'closed') throw errors.invalidState('La conversación está cerrada')
    if (before.takenBy && before.takenBy !== me) {
      const name = (await repo.userName(tx, before.takenBy)) ?? 'otra persona'
      if (!input.force || scope.auth.role !== 'admin') {
        throw errors.conflict(`La conversación ya la atiende ${name}`, {
          takenBy: { id: before.takenBy, name },
        })
      }
    }
    if (before.takenBy !== me || before.botPausedReason !== 'taken' || !before.botPaused) {
      const after = await repo.updateConversation(tx, id, {
        takenBy: me,
        takenAt: now,
        botPaused: true,
        botPausedAt: before.botPaused ? before.botPausedAt : now,
        botPausedReason: 'taken',
      })
      if (!before.botPaused) {
        await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.bot_paused', {
          leadId: before.leadId,
          conversationId: id,
          reason: 'taken',
        })
      }
      await audit(tx, scope, {
        action: 'conversation.taken',
        entity: 'conversation',
        entityId: id,
        diff: { leadId: before.leadId, from: before.takenBy, force: input.force },
      })
      await publishTaken(tx, scope, after)
    }
    return itemIn(tx, scope, id, now)
  })
}

/** Soltar. `reactivated` = el Empleado IA estaba en pausa y vuelve (atiende lo pendiente). */
export async function releaseConversation(
  scope: Scope,
  id: string,
  now: Date,
): Promise<{ item: InboxItem; reactivated: boolean }> {
  return scope.db.run(async (tx) => {
    await itemIn(tx, scope, id, now)
    const before = await repo.lockConversation(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    if (before.takenBy && before.takenBy !== scope.auth.userId && scope.auth.role !== 'admin') {
      throw errors.conflict(
        'Solo quien atiende la conversación o un administrador puede devolverla al Empleado IA',
      )
    }
    if (before.takenBy || before.botPaused) {
      const after = await repo.updateConversation(tx, id, {
        takenBy: null,
        takenAt: null,
        botPaused: false,
        botPausedAt: null,
        botPausedReason: null,
        // devolverla al Empleado IA también quita «escalado» (si no, el chat quedaría
        // marcado y las compuertas de reanudación lo seguirían tratando como en manos de una persona).
        ...(before.status === 'escalated' ? { status: 'active' } : {}),
      })
      if (before.botPaused) {
        await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.bot_unpaused', {
          leadId: before.leadId,
          conversationId: id,
          by: 'team',
        })
      }
      // devolver al Empleado IA un chat marcado como spam = «No es spam».
      await releasedFromSpam(tx, scope, before, now)
      await audit(tx, scope, {
        action: 'conversation.released',
        entity: 'conversation',
        entityId: id,
        diff: { leadId: before.leadId, from: before.takenBy },
      })
      await publishTaken(tx, scope, after)
    }
    return { item: await itemIn(tx, scope, id, now), reactivated: before.botPaused }
  })
}
