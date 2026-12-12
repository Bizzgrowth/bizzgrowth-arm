import type { SendMessageInput } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { conversations, messages, whatsappGroups } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { replyRefOf } from '../inbox-messages/outbound-media'
import { markDelivery } from '../messaging/outbound'
import { botCtx, insertMessage } from '../messaging/store'
import { resolveChannel } from '../whatsapp/channels'
import { lineAuthor } from './author'
import { groupConversation } from './repo'
import { groupsEnabled } from './service'

/*
 * Responder a un GRUPO desde la Bandeja (`POST /v1/conversations/:id/messages`,
 * `conversations:write`): sale como la LÍNEA que está en el grupo (nunca por otra) y queda con el
 * usuario que lo envió (`sender_user_id`, autor «la línea» con su usuario). Sin ventana de 24 h ni
 * anti-spam de clientes (es un chat del equipo), sin pausar a nadie y sin IA. Solo texto, con cita
 * opcional (`GROUP_FEATURES`). El envío lo hace el worker (`message.outbound_requested`).
 */

type MessageRow = typeof messages.$inferSelect
type ConversationRow = typeof conversations.$inferSelect
type Deps = Pick<AppDeps, 'data' | 'logger' | 'integrations' | 'env' | 'cipher'>

/** Si `id` es un chat de grupo, guarda la respuesta y pide su envío; si no, null. */
export async function insertGroupReply(
  tx: Tx,
  scope: Scope,
  id: string,
  input: SendMessageInput,
): Promise<MessageRow | null> {
  const found = await groupConversation(tx, id)
  if (!found) return null
  // Interruptor apagado: el grupo no está en la Bandeja (mismo 404 que lo inexistente).
  if (!(await groupsEnabled(tx, scope.auth.tenant.id))) throw errors.notFound('Conversación')
  const { conv, group } = found
  if (input.replyToId) {
    const [quoted] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, input.replyToId), eq(messages.conversationId, conv.id)))
    if (!quoted) throw errors.notFound('Mensaje')
  }
  if (conv.status === 'closed') {
    await tx.update(conversations).set({ status: 'active' }).where(eq(conversations.id, conv.id))
  }
  const row = await insertMessage(tx, {
    tenantId: conv.tenantId,
    conversationId: conv.id,
    leadId: null,
    role: 'assistant',
    content: input.content,
    senderUserId: scope.auth.userId,
    deliveryStatus: 'pending',
    channelId: group.channelId,
    extra: {
      kind: 'text',
      replyToId: input.replyToId ?? null,
      author: lineAuthor(scope.auth.userId),
    },
  })
  await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
    conversationId: conv.id,
    messageId: row.id,
  })
  await audit(tx, scope, {
    action: 'message.sent',
    entity: 'message',
    entityId: row.id,
    diff: { conversationId: conv.id, group: true },
  })
  return row
}

const note = (deps: Deps, conv: ConversationRow, text: string) =>
  deps.data.withTenant(botCtx(conv.tenantId), (tx) =>
    insertMessage(tx, {
      tenantId: conv.tenantId,
      conversationId: conv.id,
      leadId: null,
      role: 'system',
      content: `⚠️ Mensaje no entregado. ${text}`,
    }),
  )

/** Worker: envía al grupo por SU línea (Evolution); lo no enviado queda `failed` con nota. */
export async function sendGroupReply(
  deps: Deps,
  tenantId: string,
  conv: ConversationRow,
  msg: MessageRow,
): Promise<void> {
  if (!conv.groupId) return
  const [group] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select()
      .from(whatsappGroups)
      .where(eq(whatsappGroups.id, conv.groupId ?? '')),
  )
  if (!group) return
  const channel = await resolveChannel(deps, tenantId, {
    channelId: group.channelId,
    channelType: 'whatsapp',
  })
  // Solo por la línea que está en el grupo: otra línea no es miembro y WhatsApp lo rechazaría.
  if (!channel || channel.row.id !== group.channelId) {
    await markDelivery(deps, msg.id, 'failed')
    await note(deps, conv, 'La línea de WhatsApp de este grupo no está conectada.')
    return
  }
  const replyTo = await replyRefOf(deps, tenantId, msg)
  try {
    let res: { messageId: string | null }
    try {
      res = await channel.provider.sendText(
        group.jid,
        msg.content,
        replyTo ? { replyTo } : undefined,
      )
    } catch (err) {
      if (!replyTo) throw err
      // La cita falló (mensaje muy viejo o sin autor): sale sin cita antes que no salir.
      res = await channel.provider.sendText(group.jid, msg.content)
    }
    await markDelivery(deps, msg.id, 'sent', res.messageId, channel.row.id)
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId }, 'grupos: respuesta no enviada')
    await markDelivery(deps, msg.id, 'failed', null, channel.row.id)
    await note(deps, conv, 'WhatsApp no aceptó el mensaje para el grupo. Intenta de nuevo.')
  }
}
