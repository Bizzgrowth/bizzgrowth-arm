import { and, eq, isNull } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { whatsappChannels, whatsappNumbers } from '../../db/schema'

/*
 * Vía de una conversación de WhatsApp (CANALES-Y-BANDEJA.md §5.3): el NÚMERO (bandeja) es el
 * de la vía por la que escribió el cliente por última vez (`last_inbound_channel_id`) y sale por
 * la vía ACTIVA de ese número; sin entrante con vía (historial anterior) se usa el número
 * predeterminado. La comparten la respuesta humana (API), la bandeja y el worker.
 */

export interface ConversationRoute {
  numberId: string
  warmupUntil: Date | null
  /** Vía activa (la que envía); null si el número no tiene una. */
  active: {
    id: string
    provider: string
    status: string
    qualityRating: string | null
  } | null
}

export async function conversationRoute(
  tx: Tx,
  conv: { lastInboundChannelId: string | null },
): Promise<ConversationRoute | null> {
  let numberId: string | null = null
  if (conv.lastInboundChannelId) {
    const [via] = await tx
      .select({ numberId: whatsappChannels.numberId })
      .from(whatsappChannels)
      .where(eq(whatsappChannels.id, conv.lastInboundChannelId))
    numberId = via?.numberId ?? null
  }
  const [n] = await tx
    .select({
      id: whatsappNumbers.id,
      warmupUntil: whatsappNumbers.warmupUntil,
      activeId: whatsappChannels.id,
      provider: whatsappChannels.provider,
      status: whatsappChannels.status,
      qualityRating: whatsappChannels.qualityRating,
    })
    .from(whatsappNumbers)
    .leftJoin(whatsappChannels, eq(whatsappChannels.id, whatsappNumbers.activeChannelId))
    .where(
      and(
        numberId ? eq(whatsappNumbers.id, numberId) : eq(whatsappNumbers.isDefault, true),
        isNull(whatsappNumbers.archivedAt),
      ),
    )
    .limit(1)
  if (!n) return null
  return {
    numberId: n.id,
    warmupUntil: n.warmupUntil,
    active:
      n.activeId && n.provider && n.status
        ? { id: n.activeId, provider: n.provider, status: n.status, qualityRating: n.qualityRating }
        : null,
  }
}
