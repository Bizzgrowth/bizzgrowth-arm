import { isNotNull } from 'drizzle-orm'
import { conversations } from '../../db/schema'

/*
 * Dos clases de conversación: de un CONTACTO (con lead: clientes y contactos) y de un
 * GRUPO de WhatsApp (sin lead, `group_id`; `inbox-groups/**`). Todo lo que trabaja con el lead
 * (Empleado IA, pausa, escalaciones, ventana de 24 h, bloqueo, perfil…) solo ve las de contacto:
 * una de grupo responde como inexistente.
 */

/** Condición SQL: conversación de un contacto (con lead). */
export const contactConversation = isNotNull(conversations.leadId)

/** La conversación con su lead (null si es de un grupo o no existe). */
export function withLead<T extends { leadId: string | null }>(
  row: T | null | undefined,
): (T & { leadId: string }) | null {
  return row?.leadId ? (row as T & { leadId: string }) : null
}
