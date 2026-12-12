import { MESSAGING_CAPABILITIES, type Message, withinWindow } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, leads, messageRevisions, messageStars, messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { readMedia, readReactions } from '../messaging/rich-message'
import { canModerate, decorateOne } from './decorate'
import { nextReactions } from './updates'
import {
  assertFeature,
  assertSameVia,
  conversationVia,
  groupLead,
  providerFailure,
  unsupported,
} from './via'

/*
 * Acciones de una persona sobre un mensaje: reaccionar, editar y estrella (eliminar,
 * ocultar y restaurar en `remove.ts`). Primero se valida TODO dentro de la transacción (RLS: lo
 * ajeno es 404), luego se llama al proveedor FUERA de la transacción y al final se guarda el
 * cambio con su auditoría. Un fallo del proveedor no cambia nada.
 *
 * mientras el CRM habla con el proveedor, el mensaje queda con `pending_action`: el eco del
 * webhook (Evolution avisa también de lo que hace la API) no se registra como «desde el celular».
 */

export type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger'>
const MESSAGE_NOT_FOUND = 'Mensaje'

export async function loadMessage(tx: Tx, conversationId: string, messageId: string) {
  const [row] = await tx
    .select({ m: messages, c: conversations, l: leads })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .leftJoin(leads, eq(leads.id, conversations.leadId))
    .where(and(eq(messages.id, messageId), eq(messages.conversationId, conversationId)))
    .limit(1)
  if (!row || row.m.role === 'system') throw errors.notFound(MESSAGE_NOT_FOUND)
  // un chat de GRUPO no tiene lead (estrella, ocultar, historial e info sí aplican; lo que
  // pasa por el proveedor lo frena `groupLead`).
  if (!row.l && !row.c.groupId) throw errors.notFound(MESSAGE_NOT_FOUND)
  return { msg: row.m, conv: row.c, lead: row.l }
}

export const changed = (
  tx: Tx,
  row: typeof messages.$inferSelect,
  change: 'status' | 'edited' | 'deleted' | 'reaction' | 'hidden' | 'restored',
) =>
  publishEvent(tx, row.tenantId, 'message.updated', {
    id: row.id,
    conversationId: row.conversationId,
    change,
  })

export async function reload(
  scope: Scope,
  conversationId: string,
  messageId: string,
): Promise<Message> {
  return scope.db.read(async (tx) => {
    const { msg } = await loadMessage(tx, conversationId, messageId)
    return decorateOne(tx, scope, msg)
  })
}

export const ref = (m: typeof messages.$inferSelect) => ({
  id: m.whatsappMessageId ?? '',
  fromMe: m.role !== 'user',
  text: m.content,
})

/** marca (o quita) la acción del CRM en curso hacia el proveedor. */
export async function setPending(
  scope: Scope,
  messageId: string,
  action: 'edit' | 'delete' | null,
  now: Date,
) {
  await scope.db.run((tx) =>
    tx
      .update(messages)
      .set({ pendingAction: action, pendingActionAt: action ? now : null })
      .where(eq(messages.id, messageId)),
  )
}

/** Llama al proveedor con la marca puesta; si falla, la quita y responde 502 sin detalles. */
export async function withPending(
  scope: Scope,
  messageId: string,
  action: 'edit' | 'delete',
  now: Date,
  call: () => Promise<void>,
) {
  await setPending(scope, messageId, action, now)
  try {
    await call()
  } catch (err) {
    await setPending(scope, messageId, null, now)
    throw providerFailure(err)
  }
}

export async function react(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
  emoji: string | null,
): Promise<Message> {
  const { msg, conv, lead } = await scope.db.read((tx) =>
    loadMessage(tx, conversationId, messageId),
  )
  if (msg.deletedAt) throw errors.invalidState('No se puede reaccionar a un mensaje eliminado')
  const via = await conversationVia(deps, scope.auth.tenant.id, conv, groupLead(lead, 'react'))
  assertFeature(via, 'react')
  assertSameVia(via, msg)
  if (!via.channel?.provider.react || !via.to) throw unsupported('La vía no permite reacciones.')
  try {
    await via.channel.provider.react(via.to, ref(msg), emoji)
  } catch (err) {
    throw providerFailure(err)
  }
  await scope.db.run(async (tx) => {
    const { msg: fresh } = await loadMessage(tx, conversationId, messageId)
    const reactions = nextReactions(
      readReactions(fresh.reactions),
      'team',
      scope.auth.userId,
      emoji,
      deps.integrations.clock.now(),
    )
    await tx.update(messages).set({ reactions }).where(eq(messages.id, messageId))
    await changed(tx, fresh, 'reaction')
  })
  return reload(scope, conversationId, messageId)
}

export async function editMessage(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
  content: string,
): Promise<Message> {
  const now = deps.integrations.clock.now()
  const { msg, conv, lead } = await scope.db.read((tx) =>
    loadMessage(tx, conversationId, messageId),
  )
  if (msg.role !== 'assistant' || msg.deletedAt) {
    throw errors.invalidState('Solo puedes editar mensajes enviados por el equipo')
  }
  if (msg.senderUserId !== scope.auth.userId && !canModerate(scope)) {
    throw errors.forbidden()
  }
  const via = await conversationVia(deps, scope.auth.tenant.id, conv, groupLead(lead, 'edit'))
  assertFeature(via, 'edit')
  assertSameVia(via, msg)
  const caps = via.provider ? MESSAGING_CAPABILITIES[via.provider] : null
  if (!withinWindow(caps?.editWindowMinutes ?? null, msg.createdAt, now)) {
    throw new AppError(
      409,
      'OUTSIDE_EDIT_WINDOW',
      `WhatsApp solo deja editar durante ${caps?.editWindowMinutes ?? 0} minutos después de enviar`,
    )
  }
  const provider = via.channel?.provider
  const to = via.to
  if (!provider?.editMessage || !to) throw unsupported('La vía no permite editar.')
  if (content === msg.content) return reload(scope, conversationId, messageId)
  await withPending(scope, messageId, 'edit', now, () =>
    provider.editMessage ? provider.editMessage(to, ref(msg), content) : Promise.resolve(),
  )
  await scope.db.run(async (tx) => {
    // Lo vigente justo antes (si llegó otra edición mientras tanto, esa es la versión anterior).
    const { msg: fresh } = await loadMessage(tx, conversationId, messageId)
    await tx.insert(messageRevisions).values({
      tenantId: msg.tenantId,
      messageId,
      action: 'edit',
      actor: 'team',
      actorUserId: scope.auth.userId,
      content: fresh.content,
      via: 'crm',
    })
    const media = readMedia(fresh)
    await tx
      .update(messages)
      .set({
        content,
        editedAt: now,
        pendingAction: null,
        pendingActionAt: null,
        ...(fresh.media && media ? { media: { ...media, caption: content } } : {}),
      })
      .where(eq(messages.id, messageId))
    await changed(tx, msg, 'edited')
    await audit(tx, scope, {
      action: 'message.edited',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId },
    })
  })
  return reload(scope, conversationId, messageId)
}

/** Estrella PERSONAL (cualquier rol que vea la conversación). */
export async function starMessage(
  scope: Scope,
  conversationId: string,
  messageId: string,
  starred: boolean,
) {
  await scope.db.run(async (tx) => {
    const { msg } = await loadMessage(tx, conversationId, messageId)
    if (starred) {
      await tx
        .insert(messageStars)
        .values({
          userId: scope.auth.userId,
          messageId,
          conversationId,
          tenantId: msg.tenantId,
        })
        .onConflictDoNothing()
    } else {
      await tx
        .delete(messageStars)
        .where(
          and(eq(messageStars.userId, scope.auth.userId), eq(messageStars.messageId, messageId)),
        )
    }
  })
  return { messageId, starred }
}
