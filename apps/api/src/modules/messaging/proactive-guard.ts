import type { ProactiveBlockReason } from '@inmobiliaria/contracts'
import { and, count, eq, gt, ne } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { excludedContacts, notificationLogs } from '../../db/schema'
import type { ConversationRoute } from './conversation-route'

/*
 * Anti-spam de los mensajes PROACTIVOS (CANALES-Y-BANDEJA.md §7): lo que una persona envía
 * a un cliente FUERA de la ventana de 24 h (reapertura). Las respuestas dentro de la ventana no
 * pasan por aquí. Reglas:
 *  - contacto excluido (incluye "no me escriban más", `opt_out`) → nunca;
 *  - número QR en calentamiento (`warmup_until`) → nada proactivo;
 *  - calidad ROJA del número en Meta → proactivos en pausa;
 *  - máximo 2 proactivos por contacto cada 24 h (avisos enviados por mensajería, no correo, +
 *    la reapertura).
 * El horario laboral no se aplica a la reapertura de un asesor: la escribe una persona en
 * ese momento y posponerla la confundiría (sí aplica a los automáticos, §7).
 */

export const MAX_PROACTIVE_PER_CONTACT_24H = 2
const DAY = 24 * 3600_000

export interface GuardInput {
  tenantId: string
  phone: string | null
  route: ConversationRoute | null
  reopenSentAt: Date | null
  now: Date
  /** tope por contacto en 24 h de la inmobiliaria (`inbox_settings`; por defecto 2). */
  maxPer24h?: number
}

export async function proactiveBlock(tx: Tx, g: GuardInput): Promise<ProactiveBlockReason | null> {
  if (g.phone) {
    const [excluded] = await tx
      .select({ id: excludedContacts.id })
      .from(excludedContacts)
      .where(and(eq(excludedContacts.tenantId, g.tenantId), eq(excludedContacts.phone, g.phone)))
      .limit(1)
    if (excluded) return 'opt_out'
  }
  const provider = g.route?.active?.provider
  if (provider === 'evolution' && g.route?.warmupUntil && g.route.warmupUntil > g.now) {
    return 'warmup'
  }
  if (provider === 'meta' && g.route?.active?.qualityRating === 'RED') return 'quality'
  const since = new Date(g.now.getTime() - DAY)
  let sent = g.reopenSentAt && g.reopenSentAt > since ? 1 : 0
  if (g.phone) {
    const [row] = await tx
      .select({ n: count() })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.tenantId, g.tenantId),
          eq(notificationLogs.recipientPhone, g.phone),
          eq(notificationLogs.recipientType, 'client'),
          eq(notificationLogs.status, 'sent'),
          // El correo no cuenta: el tope protege el número de WhatsApp.
          ne(notificationLogs.channel, 'email'),
          gt(notificationLogs.createdAt, since),
        ),
      )
    sent += row?.n ?? 0
  }
  return sent >= (g.maxPer24h ?? MAX_PROACTIVE_PER_CONTACT_24H) ? 'limit' : null
}

export function proactiveBlockMessage(reason: ProactiveBlockReason): string {
  switch (reason) {
    case 'opt_out':
      return 'Este contacto pidió no recibir mensajes (está en contactos excluidos).'
    case 'warmup':
      return 'Este número tiene activa la «protección de número nuevo»: solo responde a quien le escribe. Si el número no es nuevo, quítala en Conectores › Canales (menú «⋯» del número).'
    case 'quality':
      return 'Meta marcó la calidad del número en rojo: los mensajes de reapertura están en pausa.'
    case 'limit':
      return 'Este cliente ya recibió el máximo de mensajes sin haber escrito en las últimas 24 h (límite contra spam, editable en Configuración › Bandeja).'
    case 'blocked':
      return 'Este contacto está bloqueado: desbloquéalo para escribirle.'
    case 'unanswered':
      return 'El cliente aún no responde: ya enviaste el máximo de mensajes de un chat nuevo (límite contra spam, editable en Configuración › Bandeja).'
    case 'daily_new_chats':
      return 'Esta línea ya abrió el máximo de chats nuevos de hoy (protección contra bloqueos de WhatsApp, editable en Configuración › Bandeja).'
  }
}
