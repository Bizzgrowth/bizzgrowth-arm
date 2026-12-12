import type { Message } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { messages } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { assertCanReply, loadForReply } from '../inbox/reply'
import { changed, type Deps, loadMessage, reload } from './actions'

/*
 * «⚠ No entregado → Reintentar»: vuelve a enviar por la vía ACTIVA un mensaje del equipo
 * que quedó `failed` (canal caído, ventana, número sin WhatsApp…). Valida otra vez TODO lo de un
 * envío nuevo (bloqueo, ventana de 24 h, anti-spam) y reutiliza el mismo flujo del outbox
 * (`message.outbound_requested`); no crea un mensaje nuevo, así la conversación no se duplica.
 * Los mensajes del asistente de IA no se reintentan desde aquí: los reintenta su propio flujo.
 */
export async function retryMessage(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  messageId: string,
): Promise<Message> {
  const now = deps.integrations.clock.now()
  await scope.db.run(async (tx) => {
    const { conv, lead } = await loadForReply(tx, conversationId)
    const { msg } = await loadMessage(tx, conversationId, messageId)
    if (msg.role !== 'assistant' || !msg.senderUserId || msg.deliveryStatus !== 'failed') {
      throw errors.invalidState('Solo se reintentan mensajes del equipo que no se entregaron')
    }
    if (msg.deletedAt) throw errors.invalidState('El mensaje fue eliminado')
    const gate = await assertCanReply(tx, conv, lead, now)
    await tx
      .update(messages)
      .set({ deliveryStatus: 'pending', ...(gate.channelId ? { channelId: gate.channelId } : {}) })
      .where(eq(messages.id, messageId))
    await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
      conversationId,
      messageId,
      ...(gate.reopen ? { reopen: 'text' as const } : {}),
    })
    await changed(tx, msg, 'status')
    await audit(tx, scope, {
      action: 'message.retried',
      entity: 'message',
      entityId: messageId,
      diff: { conversationId },
    })
  })
  return reload(scope, conversationId, messageId)
}
