import {
  MESSAGING_CAPABILITIES,
  type Message,
  type MessageRevision,
  withinWindow,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { messageRevisions, messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { changed, type Deps, loadMessage, ref, reload, withPending } from './actions'
import { canSeeRemoved, inboxSettingsOf, policyAllows } from './policy'
import { markPreviewRemoved } from './preview'
import { revisionsByMessage, toRevision, userNames } from './revisions'
import { assertFeature, assertSameVia, conversationVia, groupLead, unsupported } from './via'

/*
 * Eliminar y ocultar mensajes (decisión del usuario):
 *  - «Eliminar para todos» (CRM): se borra también en el WhatsApp del cliente (dentro del plazo y
 *    si la vía lo permite) y en el CRM queda «Eliminado para todos por <asesor>» CON el contenido
 *    (trazabilidad). Política: Configuración › Bandeja › «Eliminar para todos».
 *  - «Eliminar para mí» (CRM): se oculta del hilo con la marca «Mensaje oculto por <asesor>»,
 *    expandible; el admin lo restaura. Política: Configuración › Bandeja › «Eliminar para mí».
 *    Es también la forma de quitar del CRM lo que se borró desde el celular o borró el cliente.
 *  - Todo queda en `message_revisions` (quién, cuándo, por qué vía) y en la auditoría.
 * El asistente de IA no tiene ninguna de estas acciones (lista blanca de la pasarela).
 */

async function hideMessage(deps: Deps, scope: Scope, conversationId: string, messageId: string) {
  const now = deps.integrations.clock.now()
  const { msg } = await scope.db.read((tx) => loadMessage(tx, conversationId, messageId))
  if (msg.hiddenAt) return reload(scope, conversationId, messageId)
  const settings = await scope.db.read((tx) => inboxSettingsOf(tx, msg.tenantId))
  if (!policyAllows(settings.hide_for_me, scope, msg.senderUserId)) throw errors.forbidden()
  await scope.db.run(async (tx) => {
    await tx.insert(messageRevisions).values({
      tenantId: msg.tenantId,
      messageId,
      action: 'hide',
      actor: 'team',
      actorUserId: scope.auth.userId,
      content: msg.content,
      via: 'crm',
    })
    await tx
      .update(messages)
      .set({ hiddenAt: now, hiddenBy: scope.auth.userId })
      .where(eq(messages.id, messageId))
    await changed(tx, msg, 'hidden')
    await audit(tx, scope, {
      action: 'message.hidden',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId },
    })
  })
  return reload(scope, conversationId, messageId)
}

export async function deleteMessage(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
  target: 'me' | 'everyone',
): Promise<Message> {
  if (target === 'me') return hideMessage(deps, scope, conversationId, messageId)
  const now = deps.integrations.clock.now()
  const { msg, conv, lead } = await scope.db.read((tx) =>
    loadMessage(tx, conversationId, messageId),
  )
  if (msg.role !== 'assistant') {
    throw errors.invalidState('Solo se pueden eliminar para todos los mensajes del equipo')
  }
  if (msg.deletedAt) return reload(scope, conversationId, messageId)
  const settings = await scope.db.read((tx) => inboxSettingsOf(tx, msg.tenantId))
  if (!policyAllows(settings.delete_for_everyone, scope, msg.senderUserId)) throw errors.forbidden()
  const via = await conversationVia(
    deps,
    scope.auth.tenant.id,
    conv,
    groupLead(lead, 'deleteForEveryone'),
  )
  assertFeature(via, 'deleteForEveryone')
  assertSameVia(via, msg)
  const caps = via.provider ? MESSAGING_CAPABILITIES[via.provider] : null
  if (!withinWindow(caps?.deleteWindowMinutes ?? null, msg.createdAt, now)) {
    throw new AppError(
      409,
      'OUTSIDE_EDIT_WINDOW',
      'Pasó el tiempo que WhatsApp permite para eliminar para todos. Puedes eliminarlo solo en el CRM.',
    )
  }
  const provider = via.channel?.provider
  const to = via.to
  if (!provider?.deleteForEveryone || !to) {
    throw unsupported('La vía no permite eliminar para todos.')
  }
  await withPending(scope, messageId, 'delete', now, () =>
    provider.deleteForEveryone ? provider.deleteForEveryone(to, ref(msg)) : Promise.resolve(),
  )
  await scope.db.run(async (tx) => {
    await tx.insert(messageRevisions).values({
      tenantId: msg.tenantId,
      messageId,
      action: 'delete',
      actor: 'team',
      actorUserId: scope.auth.userId,
      content: msg.content,
      via: 'crm',
    })
    await tx
      .update(messages)
      .set({
        deletedAt: now,
        deletedBy: 'team',
        deletedVia: 'crm',
        deletedByUserId: scope.auth.userId,
        pendingAction: null,
        pendingActionAt: null,
      })
      .where(eq(messages.id, messageId))
    await markPreviewRemoved(tx, msg)
    await changed(tx, msg, 'deleted')
    await audit(tx, scope, {
      action: 'message.deleted_for_everyone',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId, provider: via.provider },
    })
  })
  return reload(scope, conversationId, messageId)
}

/** Admin: vuelve a mostrar en el hilo un mensaje oculto «para mí». */
export async function restoreMessage(
  scope: Scope,
  conversationId: string,
  messageId: string,
): Promise<Message> {
  await scope.db.run(async (tx) => {
    const { msg } = await loadMessage(tx, conversationId, messageId)
    if (!msg.hiddenAt) return
    await tx.insert(messageRevisions).values({
      tenantId: msg.tenantId,
      messageId,
      action: 'restore',
      actor: 'team',
      actorUserId: scope.auth.userId,
      content: msg.content,
      via: 'crm',
    })
    await tx
      .update(messages)
      .set({ hiddenAt: null, hiddenBy: null })
      .where(eq(messages.id, messageId))
    await changed(tx, msg, 'restored')
    await audit(tx, scope, {
      action: 'message.restored',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId },
    })
  })
  return reload(scope, conversationId, messageId)
}

/**
 * Historial de un mensaje (todo el equipo). Si el mensaje está eliminado u oculto y el rol
 * no puede ver ese contenido (Configuración › Bandeja), las versiones llegan sin texto.
 */
export async function messageRevisionsOf(
  scope: Scope,
  conversationId: string,
  messageId: string,
): Promise<{ items: MessageRevision[] }> {
  return scope.db.read(async (tx) => {
    const { msg } = await loadMessage(tx, conversationId, messageId)
    const { byMessage, userIds } = await revisionsByMessage(tx, [messageId])
    const names = await userNames(tx, userIds)
    const settings = await inboxSettingsOf(tx, msg.tenantId)
    const items = (byMessage.get(messageId) ?? []).map((r) => toRevision(r, names))
    const withheld =
      !!(msg.deletedAt || msg.hiddenAt) &&
      !canSeeRemoved(scope.auth.role, settings.deleted_content_visibility)
    return { items: withheld ? items.map((r) => ({ ...r, content: '' })) : items }
  })
}
