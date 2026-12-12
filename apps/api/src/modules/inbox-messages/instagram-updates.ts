import type { InboundMessage, MessageUpdate } from '../../integrations/whatsapp'

/*
 * Instagram/Messenger: la reacción (`message_reactions`) y el mensaje anulado por el
 * cliente (`is_deleted`) llegan como "mensajes" del webhook; se convierten en una actualización
 * del mensaje citado (`reaction.mid` / `quotedId` = mid del anulado). El eco (`is_echo`) de una
 * reacción de la cuenta cuenta como del equipo.
 */
export function instagramUpdate(
  job: Pick<InboundMessage, 'type' | 'reaction' | 'deleted' | 'quotedId' | 'fromMe'>,
): MessageUpdate | null {
  if (job.type === 'reaction' && job.reaction?.mid) {
    return {
      kind: 'reaction',
      id: job.reaction.mid,
      emoji: job.reaction.action === 'unreact' ? null : job.reaction.emoji,
      fromMe: job.fromMe,
    }
  }
  if (job.deleted && job.quotedId) return { kind: 'delete', id: job.quotedId, fromMe: job.fromMe }
  return null
}
