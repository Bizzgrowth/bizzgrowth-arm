import { and, eq } from 'drizzle-orm'
import { messages } from '../../db/schema'
import type { NotifierDeps } from './notifier'
import { activeConversation, botCtx, insertMessage } from './store'

/*
 * Aviso AUTOMÁTICO entregado al cliente (confirmación de cita con la dirección, recordatorios,
 * cambios, cancelaciones…): además del registro en `notification_logs`, queda como mensaje saliente
 * de la conversación del cliente (`details.automatic = true`). Así el equipo lo ve en la Bandeja
 * con la marca «Aviso automático» y el Empleado IA lo tiene en su memoria (si ya le dio la
 * dirección, lo sabe). Sin duplicados: el id del proveedor del envío identifica el mensaje.
 * Nunca lanza: guardar el espejo no puede tumbar el aviso.
 */

export async function recordAutomaticNotice(
  deps: NotifierDeps,
  a: {
    tenantId: string
    leadId: string
    text: string
    providerMessageId: string | null
    notice: string | null
  },
): Promise<void> {
  const text = a.text.trim()
  if (!text) return
  try {
    await deps.data.withTenant(botCtx(a.tenantId), async (tx) => {
      const conv = await activeConversation(tx, a.tenantId, a.leadId)
      if (a.providerMessageId) {
        const [dup] = await tx
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conv.id),
              eq(messages.whatsappMessageId, a.providerMessageId),
            ),
          )
          .limit(1)
        if (dup) return
      }
      await insertMessage(tx, {
        tenantId: a.tenantId,
        conversationId: conv.id,
        leadId: a.leadId,
        role: 'assistant',
        content: text,
        whatsappMessageId: a.providerMessageId,
        deliveryStatus: 'sent',
        extra: { details: { automatic: true, notice: a.notice } },
      })
    })
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo guardar el aviso automático en el chat')
  }
}
