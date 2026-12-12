import type { Message } from '@inmobiliaria/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { contactConversationIds } from '../inbox/contact-thread'
import { assertCanReply, loadForReply } from '../inbox/reply'
import { readMedia } from '../messaging/rich-message'
import { insertMessage, setBotPaused } from '../messaging/store'
import { loadMessage } from './actions'
import { decorateMessages } from './decorate'
import { assertFeature, convAndLead, conversationVia } from './via'

/*
 * Reenviar un mensaje a otros chats del MISMO tenant (máx. 5). Cada destino respeta su
 * ventana de 24 h y el anti-spam (`assertCanReply`) y lo que su vía permite. El mensaje nuevo es
 * del asesor (`forwarded = true`), con el mismo texto y archivo (los archivos son del tenant).
 * Un destino que no se puede (ventana cerrada, vía sin esa función) cancela todo con su error:
 * nada queda a medias.
 */

type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger'>

/**
 * El mensaje citado es de este chat (de esta conversación o de una anterior del mismo
 * contacto); si no, 404 genérico como lo ajeno.
 */
export async function assertQuotable(tx: Tx, conversationId: string, replyToId?: string | null) {
  if (!replyToId) return
  const ids = await contactConversationIds(tx, conversationId)
  const [row] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, replyToId), inArray(messages.conversationId, ids)))
  if (!row) throw errors.notFound('Mensaje')
}

export async function forwardMessage(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
  targets: string[],
): Promise<{ items: Message[] }> {
  const unique = [...new Set(targets)].filter((t) => t !== conversationId)
  if (unique.length === 0) throw errors.validation('Elige otro chat para reenviar')
  const { msg } = await scope.db.read((tx) => loadMessage(tx, conversationId, messageId))
  if (msg.deletedAt) throw errors.invalidState('No se puede reenviar un mensaje eliminado')
  const media = readMedia(msg)
  const kind = msg.kind ?? (media ? msg.mediaType : 'text')
  const feature =
    kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'document'
      ? kind
      : kind === 'voice'
        ? 'voice'
        : null
  // Vía de cada destino (fuera de la transacción: no bloquea filas mientras consulta canales).
  for (const target of unique) {
    const { conv, lead } = await scope.db.read((tx) => convAndLead(tx, target))
    const via = await conversationVia(deps, scope.auth.tenant.id, conv, lead)
    assertFeature(via, 'forward')
    if (feature) assertFeature(via, feature)
  }
  const now = deps.integrations.clock.now()
  const rows = await scope.db.run(async (tx) => {
    const out: (typeof messages.$inferSelect)[] = []
    for (const target of unique) {
      const { conv, lead } = await loadForReply(tx, target)
      const gate = await assertCanReply(tx, conv, lead, now)
      const saved = await insertMessage(tx, {
        tenantId: conv.tenantId,
        conversationId: conv.id,
        leadId: conv.leadId,
        role: 'assistant',
        content: msg.content,
        senderUserId: scope.auth.userId,
        deliveryStatus: 'pending',
        channelId: gate.channelId,
        mediaUrl: msg.mediaUrl,
        mediaType: msg.mediaType,
        extra: {
          kind: msg.kind,
          media: media ? { ...media, transcript: null } : null,
          details: msg.details,
          forwarded: true,
        },
      })
      if (!conv.botPaused) {
        await setBotPaused(tx, conv, true, 'agent_reply')
        await emitDomainEvent(tx, conv.tenantId, 'lead.bot_paused', {
          leadId: conv.leadId,
          conversationId: conv.id,
          reason: 'agent_reply',
        })
      }
      await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
        conversationId: conv.id,
        messageId: saved.id,
        ...(gate.reopen ? { reopen: 'text' as const } : {}),
      })
      out.push(saved)
    }
    await audit(tx, scope, {
      action: 'message.forwarded',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId, targets: unique.length },
    })
    return out
  })
  return { items: await scope.db.read((tx) => decorateMessages(tx, scope, rows)) }
}
