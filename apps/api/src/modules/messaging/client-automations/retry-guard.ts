import { eq } from 'drizzle-orm'
import type { pendingMessages } from '../../../db/schema'
import { leads, messages } from '../../../db/schema'
import { safeTimezone } from '../../appointments/rules'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { nextContactTime, withinContactHours } from '../contact-hours'
import { hasNoContact, leadIdentities } from '../no-contact'
import { DB_MESSAGE_REF, type OutboundDeps } from '../outbound'
import { tenantInfo } from '../store'

/*
 * Reintentos (`pending_messages`, backoff de hasta ~31 min) de un mensaje PROACTIVO del
 * Empleado IA (seguimiento encuesta `messages.details.automation`). Las compuertas se
 * revisaron al primer intento, pero el reintento puede caer después de las 19:00 o cuando el
 * cliente ya pidió la baja. Antes de reintentar:
 *  - fuera de la franja de la Ley 2300 → se REPROGRAMA a la siguiente hora permitida (sin gastar
 *    un intento);
 *  - el cliente está en «no contactar» (`no-contact.ts`) → no sale nunca.
 * Las respuestas a lo que el cliente escribió no pasan por aquí (no son proactivas).
 */

export type RetryHold = { kind: 'hours'; until: Date } | { kind: 'no_contact' } | null

type Pending = Pick<
  typeof pendingMessages.$inferSelect,
  'tenantId' | 'leadId' | 'whatsappMessageId'
>

export async function automationRetryHold(
  deps: Pick<OutboundDeps, 'data'> & { env: Parameters<typeof contactHashKeys>[0] },
  msg: Pending,
  now: Date,
): Promise<RetryHold> {
  const ref = msg.whatsappMessageId?.startsWith(DB_MESSAGE_REF)
    ? msg.whatsappMessageId.slice(DB_MESSAGE_REF.length)
    : null
  if (!ref) return null
  const ctx = await deps.data.withSystem(async (tx) => {
    const [row] = await tx
      .select({ details: messages.details })
      .from(messages)
      .where(eq(messages.id, ref))
    const automation = (row?.details as { automation?: unknown } | null)?.automation
    if (typeof automation !== 'string') return null
    const info = await tenantInfo(tx, msg.tenantId)
    const [lead] = msg.leadId ? await tx.select().from(leads).where(eq(leads.id, msg.leadId)) : []
    return { info, lead }
  })
  if (!ctx) return null
  const hours = {
    timeZone: safeTimezone(ctx.info?.settings.timezone ?? 'America/Bogota'),
    country: ctx.info?.settings.country ?? 'CO',
  }
  if (ctx.lead) {
    const ids = leadIdentities(ctx.lead)
    const keys = contactHashKeys(deps.env)
    const blocked = await deps.data.withSystem((tx) => hasNoContact(tx, msg.tenantId, ids, keys))
    if (blocked) return { kind: 'no_contact' }
  }
  if (!withinContactHours(now, hours)) return { kind: 'hours', until: nextContactTime(now, hours) }
  return null
}
