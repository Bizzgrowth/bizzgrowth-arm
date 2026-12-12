import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { activeConversation, type ConversationRow, setBotPaused } from '../store'

/** Pausa del chat que abrió el equipo (chat nuevo de la Bandeja o eco del celular). */
export const HUMAN_STARTED = 'human_started'

/**
 * Conversación vigente del remitente. si su mensaje acaba de convertir un CONTACTO en lead
 * (`promoted`), el asistente SIGUE como lo dejó el equipo: el chat que abrió está en pausa
 * `human_started` hasta que una persona lo encienda (si ya lo encendió, se respeta). Si ese chat
 * se había cerrado por inactividad y nace uno nuevo, también nace en pausa (decisión del usuario:
 * el asistente no entra solo en un chat que empezó el equipo).
 */
export async function contactChat(
  tx: Tx,
  tenantId: string,
  leadId: string,
  promoted: boolean,
): Promise<ConversationRow> {
  if (!promoted) return activeConversation(tx, tenantId, leadId)
  const [open] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(eq(conversations.leadId, leadId), inArray(conversations.status, ['active', 'escalated'])),
    )
    .limit(1)
  const conv = await activeConversation(tx, tenantId, leadId)
  if (open || conv.botPaused) return conv
  const row = await setBotPaused(tx, conv, true, HUMAN_STARTED)
  await emitDomainEvent(tx, tenantId, 'lead.bot_paused', {
    leadId,
    conversationId: conv.id,
    reason: HUMAN_STARTED,
  })
  return row ?? conv
}
