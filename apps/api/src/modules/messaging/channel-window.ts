import {
  type ChannelType,
  META_HUMAN_AGENT_WINDOW_HOURS,
  META_STANDARD_WINDOW_HOURS,
} from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, messages } from '../../db/schema'

/*
 * Ventana de mensajería de Instagram/Messenger (política de Meta):
 *  - `open`: < 24 h desde el último mensaje del cliente → se puede escribir libremente
 *    (`messaging_type: RESPONSE`): el asistente responde y se envían los avisos al cliente.
 *  - `human_agent`: entre 24 h y 7 días → SOLO una persona del equipo puede responder, con la
 *    etiqueta `HUMAN_AGENT` (requiere la función "Human Agent" aprobada en la revisión de la app).
 *  - `closed`: > 7 días (o el cliente nunca escribió) → no se puede escribir hasta que el cliente
 *    vuelva a escribir. Nada se pierde en silencio: el envío queda `failed` con el motivo en la
 *    conversación y se avisa al asesor.
 * WhatsApp no pasa por aquí (Meta Cloud API usa plantillas aprobadas fuera de ventana).
 */

export type WindowState = 'open' | 'human_agent' | 'closed'

const HOUR = 3600_000

export function messagingWindow(lastInboundAt: Date | null, now: Date): WindowState {
  if (!lastInboundAt) return 'closed'
  const age = now.getTime() - lastInboundAt.getTime()
  if (age < META_STANDARD_WINDOW_HOURS * HOUR) return 'open'
  if (age < META_HUMAN_AGENT_WINDOW_HOURS * HOUR) return 'human_agent'
  return 'closed'
}

/** ¿El canal del lead tiene ventana de 24 h? (Instagram y Messenger). */
export const hasMessagingWindow = (channel: ChannelType | string | null | undefined) =>
  channel === 'instagram' || channel === 'messenger'

/** Fecha del último mensaje del CLIENTE en cualquier conversación del lead. */
export async function lastInboundAt(tx: Tx, leadId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ at: messages.createdAt })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(conversations.leadId, leadId), eq(messages.role, 'user')))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row?.at ?? null
}

/** Mensaje para el equipo cuando no se puede escribir al cliente por la ventana. */
export function windowClosedText(channel: string, state: WindowState, human: boolean): string {
  const label = channel === 'messenger' ? 'Messenger' : 'Instagram'
  if (state === 'human_agent' && !human) {
    return `${label} solo permite mensajes automáticos dentro de las 24 h desde el último mensaje del cliente. Un asesor puede responderle a mano (hasta 7 días).`
  }
  return `${label} no permite escribirle: pasaron más de 7 días desde el último mensaje del cliente. Hay que esperar a que vuelva a escribir o contactarlo por otro medio.`
}
