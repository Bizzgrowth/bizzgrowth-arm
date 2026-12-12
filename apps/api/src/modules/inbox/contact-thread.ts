import { CONVERSATION_STATUSES, type ThreadConversation } from '@inmobiliaria/contracts'
import { and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../../db/client'
import { conversations } from '../../db/schema'

/*
 * UN CHAT POR PERSONA (como WhatsApp). Un cliente que vuelve a escribir después de que su
 * conversación se cerró (o que se fusionó con otro lead, `whatsapp-conversations.ts`) tiene varias
 * conversaciones; la Bandeja muestra UNA fila por contacto (lead: ya es por canal, WhatsApp por
 * teléfono/LID e Instagram/Messenger por usuario) y su hilo une todas, con un separador entre ellas.
 * La conversación no guarda número propio: las del mismo lead se unen aunque hayan entrado por dos
 * números de la inmobiliaria; la fila muestra la vía de la más reciente.
 *
 * Fila del contacto = su conversación MÁS RECIENTE (`last_message_at`, `id`) sin eliminar y con
 * mensajes. Todo lo que hoy depende de la conversación (no leídos, tomar/soltar, pausa del Empleado
 * IA, etiquetas, archivar, fijar, filtros abiertas/cerradas y contadores) es el de ESA conversación:
 * las anteriores ya no reciben mensajes (el pipeline reabre la última).
 */

const newer = alias(conversations, 'newer')

/** La conversación es la fila de su contacto (no hay otra más reciente del mismo lead). */
export const latestOfContactExpr = sql<boolean>`not exists (select 1 from ${conversations} newer
  where newer.lead_id = ${conversations.leadId} and newer.tenant_id = ${conversations.tenantId}
    and newer.deleted_at is null and newer.last_message_at is not null
    and (newer.last_message_at, newer.id) > (${conversations.lastMessageAt}, ${conversations.id}))`

/**
 * Fila del contacto de una conversación (la más reciente de su lead), o null si la conversación no
 * existe, está eliminada o ninguna tiene mensajes. Usa `idx_conversations_lead_id`.
 */
export async function latestOfContact(tx: Tx, conversationId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: newer.id })
    .from(conversations)
    .innerJoin(
      newer,
      and(
        eq(newer.leadId, conversations.leadId),
        isNull(newer.deletedAt),
        isNotNull(newer.lastMessageAt),
      ),
    )
    .where(and(eq(conversations.id, conversationId), isNull(conversations.deletedAt)))
    .orderBy(desc(newer.lastMessageAt), desc(newer.id))
    .limit(1)
  return row?.id ?? null
}

const statusOf = (s: string): ThreadConversation['status'] =>
  (CONVERSATION_STATUSES as readonly string[]).includes(s)
    ? (s as ThreadConversation['status'])
    : 'active'

/**
 * Conversaciones del hilo de `conversationId`: ella misma y las ANTERIORES del mismo lead sin
 * eliminar (por fecha del último mensaje), de la más vieja a la más nueva. Vacío si no existe (o
 * no es visible por RLS).
 */
export async function contactConversations(
  tx: Tx,
  conversationId: string,
): Promise<ThreadConversation[]> {
  const newerAt = sql`coalesce(${newer.lastMessageAt}, ${newer.startedAt})`
  const rows = await tx
    .select({
      id: newer.id,
      status: newer.status,
      startedAt: newer.startedAt,
      endedAt: newer.endedAt,
    })
    .from(conversations)
    .innerJoin(
      newer,
      and(
        eq(newer.leadId, conversations.leadId),
        or(
          eq(newer.id, conversations.id),
          and(
            isNull(newer.deletedAt),
            sql`${newerAt} <= coalesce(${conversations.lastMessageAt}, ${conversations.startedAt})`,
          ),
        ),
      ),
    )
    .where(eq(conversations.id, conversationId))
    // Las 50 más recientes (un contacto normal tiene 1–3), luego de la más vieja a la vigente.
    .orderBy(desc(newerAt), desc(newer.id))
    .limit(50)
  return rows.reverse().map((r) => ({
    id: r.id,
    status: statusOf(r.status),
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
  }))
}

/** Ids de las conversaciones del hilo (búsqueda, adjuntos, destacados y citas). */
export async function contactConversationIds(tx: Tx, conversationId: string): Promise<string[]> {
  const list = await contactConversations(tx, conversationId)
  return list.length ? list.map((c) => c.id) : [conversationId]
}
