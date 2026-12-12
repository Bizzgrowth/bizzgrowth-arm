import type {
  BotPauseInput,
  BotPauseResult,
  Conversation,
  ConversationUpdateInput,
  MessageListQuery,
  MessagePage,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import { audit } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { contactConversations } from '../../inbox/contact-thread'
import { decorateMessages, messageListFilter } from '../../inbox-messages/decorate'
import { toConversation } from '../mappers'
import * as repo from '../repo'
import { CONV_NOT_FOUND, NOT_FOUND, publishConversation } from './helpers'

// --- Bot: pausa / reanudación ------------------------------------------------------------

/**
 * Pausa el bot en TODAS las conversaciones abiertas del lead (v1: solo `active`; una
 * escalada quedaba sin pausar). Si el lead no tiene ninguna abierta se crea una activa ya
 * pausada, para que la pausa aplique al próximo mensaje (v1 no pausaba nada en ese caso).
 * `reason = 'manual'` evita la reanudación automática.
 */
export async function pauseLeadBot(
  scope: Scope,
  leadId: string,
  input: BotPauseInput,
): Promise<BotPauseResult> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    const lead = await repo.findById(tx, leadId, true)
    if (!lead) throw errors.notFound(NOT_FOUND)
    let affected = await repo.pauseLeadConversations(tx, leadId, input.reason)
    if (affected.length === 0 && (await repo.openConversationCount(tx, leadId)) === 0) {
      const conv = await repo.insertConversation(tx, {
        tenantId,
        leadId,
        status: 'active',
        botPaused: true,
        botPausedAt: new Date(),
        botPausedReason: input.reason,
      })
      affected = [conv]
    }
    for (const c of affected) {
      await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
        leadId,
        conversationId: c.id,
        reason: input.reason,
      })
      await publishConversation(tx, scope, c)
    }
    if (affected.length) {
      await audit(tx, scope, {
        action: 'lead.bot_paused',
        entity: 'lead',
        entityId: leadId,
        diff: { reason: input.reason, conversations: affected.map((c) => c.id) },
      })
    }
    return { leadId, botPaused: true, conversationsAffected: affected.length }
  })
}

export async function resumeLeadBot(scope: Scope, leadId: string): Promise<BotPauseResult> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    const lead = await repo.findById(tx, leadId, true)
    if (!lead) throw errors.notFound(NOT_FOUND)
    const affected = await repo.resumeLeadConversations(tx, leadId)
    for (const c of affected) {
      await emitDomainEvent(tx, tenantId, 'lead.bot_unpaused', {
        leadId,
        conversationId: c.id,
        by: 'team',
      })
      await publishConversation(tx, scope, c)
    }
    if (affected.length) {
      await audit(tx, scope, {
        action: 'lead.bot_unpaused',
        entity: 'lead',
        entityId: leadId,
        diff: { conversations: affected.map((c) => c.id) },
      })
    }
    return { leadId, botPaused: false, conversationsAffected: affected.length }
  })
}

// --- Conversaciones y mensajes ---------------------------------------------------------

export async function listLeadConversations(
  scope: Scope,
  leadId: string,
): Promise<{ items: Conversation[] }> {
  return scope.db.read(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    const rows = await repo.leadConversations(tx, leadId)
    return { items: rows.map(toConversation) }
  })
}

export async function getConversation(scope: Scope, id: string): Promise<Conversation> {
  const row = await scope.db.read((tx) => repo.findConversation(tx, id))
  if (!row) throw errors.notFound(CONV_NOT_FOUND)
  return toConversation(row)
}

async function reloadConversation(tx: Tx, id: string): Promise<Conversation> {
  const row = await repo.findConversation(tx, id)
  if (!row) throw errors.notFound(CONV_NOT_FOUND)
  return toConversation(row)
}

/** Cambia el estado. Cerrar fija `ended_at`; reabrir lo limpia. */
export async function updateConversation(
  scope: Scope,
  id: string,
  input: ConversationUpdateInput,
): Promise<Conversation> {
  return scope.db.run(async (tx) => {
    const before = await repo.lockConversation(tx, id)
    if (!before) throw errors.notFound(CONV_NOT_FOUND)
    if (before.status !== input.status) {
      const after = await repo.updateConversation(tx, id, {
        status: input.status,
        endedAt: input.status === 'closed' ? new Date() : null,
      })
      if (!after) throw errors.notFound(CONV_NOT_FOUND)
      await audit(tx, scope, {
        action: 'conversation.updated',
        entity: 'conversation',
        entityId: id,
        diff: { status: { from: before.status, to: input.status } },
      })
      await publishConversation(tx, scope, after)
    }
    return reloadConversation(tx, id)
  })
}

export async function pauseConversationBot(
  scope: Scope,
  id: string,
  input: BotPauseInput,
): Promise<Conversation> {
  return scope.db.run(async (tx) => {
    const before = await repo.lockConversation(tx, id)
    if (!before) throw errors.notFound(CONV_NOT_FOUND)
    if (before.status === 'closed') {
      throw errors.invalidState('La conversación está cerrada')
    }
    if (!before.botPaused || before.botPausedReason !== input.reason) {
      const after = await repo.updateConversation(tx, id, {
        botPaused: true,
        botPausedAt: new Date(),
        botPausedReason: input.reason,
      })
      if (!after) throw errors.notFound(CONV_NOT_FOUND)
      await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.bot_paused', {
        leadId: after.leadId,
        conversationId: id,
        reason: input.reason,
      })
      await audit(tx, scope, {
        action: 'conversation.bot_paused',
        entity: 'conversation',
        entityId: id,
        diff: { reason: input.reason, leadId: after.leadId },
      })
      await publishConversation(tx, scope, after)
    }
    return reloadConversation(tx, id)
  })
}

export async function resumeConversationBot(scope: Scope, id: string): Promise<Conversation> {
  return scope.db.run(async (tx) => {
    const before = await repo.lockConversation(tx, id)
    if (!before) throw errors.notFound(CONV_NOT_FOUND)
    if (before.botPaused) {
      const after = await repo.updateConversation(tx, id, {
        botPaused: false,
        botPausedAt: null,
        botPausedReason: null,
      })
      if (!after) throw errors.notFound(CONV_NOT_FOUND)
      await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.bot_unpaused', {
        leadId: after.leadId,
        conversationId: id,
        by: 'team',
      })
      await audit(tx, scope, {
        action: 'conversation.bot_unpaused',
        entity: 'conversation',
        entityId: id,
        diff: { leadId: after.leadId },
      })
      await publishConversation(tx, scope, after)
    }
    return reloadConversation(tx, id)
  })
}

const msOf = (d: Date) => d.getTime()

/**
 * Mensajes por cursor (`before` = `createdAt` del más viejo ya mostrado). Nunca parte un
 * grupo de mensajes del mismo milisegundo entre dos páginas (el cursor ISO tiene precisión
 * de ms): no se pierden ni se repiten mensajes.
 */
export async function listMessages(
  scope: Scope,
  conversationId: string,
  q: MessageListQuery,
): Promise<MessagePage> {
  return scope.db.read(async (tx) => {
    // también el hilo de un chat de GRUPO (sin lead).
    if (!(await repo.conversationExists(tx, conversationId))) {
      throw errors.notFound(CONV_NOT_FOUND)
    }
    const filter = messageListFilter(scope, q)
    // `thread=contact` = esta conversación y las anteriores del contacto (un chat por persona).
    const thread = q.thread === 'contact' ? await contactConversations(tx, conversationId) : null
    const target = thread?.length ? thread.map((c) => c.id) : conversationId
    const rows = await repo.messagesBefore(tx, target, q.before, q.limit, filter)
    let hasMore = rows.length > q.limit
    let page = rows.slice(0, q.limit)
    const next = rows[q.limit]
    const oldest = page[page.length - 1]
    if (hasMore && next && oldest && msOf(next.createdAt) === msOf(oldest.createdAt)) {
      const trimmed = page.filter((m) => msOf(m.createdAt) !== msOf(oldest.createdAt))
      if (trimmed.length) {
        page = trimmed
      } else {
        // Toda la página es un mismo milisegundo con más mensajes: se entrega el grupo completo.
        const ms = new Date(msOf(oldest.createdAt)).toISOString()
        page = await repo.messagesAtMs(tx, target, ms, filter)
        hasMore = (await repo.messagesBefore(tx, target, ms, 0, filter)).length > 0
      }
    }
    const last = page[page.length - 1]
    const nextBefore = hasMore && last ? last.createdAt.toISOString() : null
    const ordered = q.order === 'desc' ? page : [...page].reverse()
    const items = await decorateMessages(tx, scope, ordered)
    return thread ? { items, nextBefore, conversations: thread } : { items, nextBefore }
  })
}
