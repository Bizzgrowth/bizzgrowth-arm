import { and, count, eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { appointments, conversations, leads, messages } from '../../db/schema'
import { META_UNDELIVERABLE_CODE } from '../../integrations/whatsapp/meta-contacts'
import { auditSystem } from '../../lib/audit'
import { publishEvent } from '../../realtime/hub'
import { insertMessage } from '../messaging/store'
import { queueAvatarPurge } from './avatar-cleanup'

/*
 * Chat nuevo por la API de Meta cuyo número resultó NO tener WhatsApp, avisado DESPUÉS
 * por el webhook de estado (`statuses[].status = failed`, `errors[].code = 131026`). Regla del
 * usuario: un número sin WhatsApp no deja registro. Si el contacto nació con ese chat (aún
 * no es lead; origen `advisor`, una sola conversación, el cliente nunca escribió, sin citas) se borra (en cascada
 * su conversación y el mensaje); si el lead ya existía, solo se marca el mensaje como no entregado
 * con una nota. Queda en la auditoría como sistema. Lo llama `numbers/webhook.ts` para la vía.
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Ids de mensajes salientes que Meta no pudo entregar por "sin WhatsApp". */
export function undeliverableIds(body: unknown): string[] {
  const out: string[] = []
  for (const entry of asArr(asObj(body).entry)) {
    for (const ch of asArr(asObj(entry).changes)) {
      for (const st of asArr(asObj(asObj(ch).value).statuses)) {
        const s = asObj(st)
        const codes = asArr(s.errors).map((e) => Number(asObj(e).code))
        if (s.status === 'failed' && codes.includes(META_UNDELIVERABLE_CODE)) {
          const id = typeof s.id === 'string' ? s.id : ''
          if (id) out.push(id)
        }
      }
    }
  }
  return out
}

export async function rollbackUndeliverable(
  deps: Pick<AppDeps, 'data'>,
  row: { id: string; tenantId: string },
  body: unknown,
): Promise<number> {
  let applied = 0
  for (const wamid of undeliverableIds(body)) {
    applied += await deps.data.withSystem(async (tx) => {
      const [hit] = await tx
        .select({ m: messages, c: conversations, l: leads })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .innerJoin(leads, eq(leads.id, conversations.leadId))
        .where(
          and(
            eq(messages.tenantId, row.tenantId),
            eq(messages.channelId, row.id),
            eq(messages.whatsappMessageId, wamid),
          ),
        )
        .limit(1)
      if (!hit?.c.openedBy || hit.c.lastInboundAt) return 0
      const [convs] = await tx
        .select({ n: count() })
        .from(conversations)
        .where(eq(conversations.leadId, hit.l.id))
      const [appts] = await tx
        .select({ n: count() })
        .from(appointments)
        .where(eq(appointments.leadId, hit.l.id))
      // solo un CONTACTO (nunca respondió: `lead_since` NULL) que nació con este chat.
      const bornHere =
        hit.l.leadSince === null &&
        hit.l.source === 'advisor' &&
        convs?.n === 1 &&
        (appts?.n ?? 0) === 0
      if (bornHere) {
        // «Nuevo chat» por QR ya pudo pedir su foto de perfil.
        await queueAvatarPurge(tx, row.tenantId, [hit.l.id])
        await tx.delete(leads).where(eq(leads.id, hit.l.id))
      } else {
        await tx.update(messages).set({ deliveryStatus: 'failed' }).where(eq(messages.id, hit.m.id))
        await insertMessage(tx, {
          tenantId: row.tenantId,
          conversationId: hit.c.id,
          leadId: hit.l.id,
          role: 'system',
          content: '⚠️ Mensaje no entregado. Este número no tiene WhatsApp.',
        })
      }
      await auditSystem(tx, {
        tenantId: row.tenantId,
        action: bornHere ? 'conversation.start_reverted' : 'message.undeliverable',
        entity: bornHere ? 'lead' : 'conversation',
        entityId: bornHere ? hit.l.id : hit.c.id,
        diff: { reason: 'no_whatsapp', code: META_UNDELIVERABLE_CODE },
      })
      await publishEvent(tx, row.tenantId, 'conversation.updated', {
        id: hit.c.id,
        leadId: hit.l.id,
        status: bornHere ? 'closed' : hit.c.status === 'escalated' ? 'escalated' : 'active',
        botPaused: true,
        takenBy: null,
        lastMessageAt: hit.c.lastMessageAt?.toISOString() ?? null,
      })
      return 1
    })
  }
  return applied
}
