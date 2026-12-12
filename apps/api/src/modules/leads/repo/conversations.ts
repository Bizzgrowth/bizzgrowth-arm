import { and, count, desc, eq, inArray, ne, or, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { conversations, messages } from '../../../db/schema'
import { contactConversation, withLead } from '../../messaging/conversation-kind'

// Conversaciones y mensajes de los leads (misma transacción `withTenant`, sin reglas de negocio).

export type ConversationRow = typeof conversations.$inferSelect
export type MessageRow = typeof messages.$inferSelect

// --- Conversaciones -------------------------------------------------------------------

const conversationStats = {
  c: conversations,
  messageCount: sql<number>`(select count(*)::int from ${messages} m where m.conversation_id = "conversations"."id")`,
  lastMessageAt: sql<
    string | null
  >`(select max(m.created_at) from ${messages} m where m.conversation_id = "conversations"."id")`,
}

/** conversación de un CONTACTO (con lead): lo único que maneja el módulo de leads. */
export type ContactConversationRow = ConversationRow & { leadId: string }

export type ConversationItemRow = ContactConversationRow & {
  messageCount: number
  lastMessageAt: Date | null
}

const toConversationRow = (r: {
  c: ConversationRow
  messageCount: number
  lastMessageAt: string | Date | null
}): ConversationItemRow | null => {
  const c = withLead(r.c)
  return c
    ? {
        ...c,
        messageCount: Number(r.messageCount ?? 0),
        lastMessageAt: r.lastMessageAt ? new Date(r.lastMessageAt) : null,
      }
    : null
}

export async function leadConversations(tx: Tx, leadId: string) {
  const rows = await tx
    .select(conversationStats)
    .from(conversations)
    .where(eq(conversations.leadId, leadId))
    .orderBy(desc(conversations.startedAt), desc(conversations.id))
  return rows.flatMap((r) => toConversationRow(r) ?? [])
}

export async function findConversation(tx: Tx, id: string): Promise<ConversationItemRow | null> {
  const [row] = await tx
    .select(conversationStats)
    .from(conversations)
    .where(and(eq(conversations.id, id), contactConversation))
    .limit(1)
  return row ? toConversationRow(row) : null
}

/** ¿existe la conversación (de un contacto o de un grupo)? Para leer su hilo. */
export async function conversationExists(tx: Tx, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1)
  return Boolean(row)
}

export async function lockConversation(tx: Tx, id: string): Promise<ContactConversationRow | null> {
  const [row] = await tx
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), contactConversation))
    .limit(1)
    .for('update')
  return withLead(row)
}

export async function updateConversation(
  tx: Tx,
  id: string,
  values: Partial<typeof conversations.$inferInsert>,
) {
  const [row] = await tx
    .update(conversations)
    .set(values)
    .where(and(eq(conversations.id, id), contactConversation))
    .returning()
  return withLead(row)
}

/**
 * Pausa las conversaciones abiertas (no cerradas) del lead que no estén ya pausadas con el
 * mismo motivo. Devuelve las afectadas.
 */
export async function pauseLeadConversations(
  tx: Tx,
  leadId: string,
  reason: string,
): Promise<ConversationRow[]> {
  return tx
    .update(conversations)
    .set({ botPaused: true, botPausedAt: sql`now()`, botPausedReason: reason })
    .where(
      and(
        eq(conversations.leadId, leadId),
        ne(conversations.status, 'closed'),
        or(
          eq(conversations.botPaused, false),
          sql`${conversations.botPausedReason} is distinct from ${reason}`,
        ),
      ),
    )
    .returning()
}

export async function resumeLeadConversations(tx: Tx, leadId: string) {
  return tx
    .update(conversations)
    .set({ botPaused: false, botPausedAt: null, botPausedReason: null })
    .where(
      and(
        eq(conversations.leadId, leadId),
        ne(conversations.status, 'closed'),
        eq(conversations.botPaused, true),
      ),
    )
    .returning()
}

export async function openConversationCount(tx: Tx, leadId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(conversations)
    .where(and(eq(conversations.leadId, leadId), ne(conversations.status, 'closed')))
  return row?.n ?? 0
}

export async function insertConversation(tx: Tx, values: typeof conversations.$inferInsert) {
  const [row] = await tx.insert(conversations).values(values).returning()
  if (!row) throw new Error('No se pudo crear la conversación')
  return row
}

// --- Mensajes --------------------------------------------------------------------------

/**
 * Los `limit + 1` mensajes más recientes anteriores a `before` (comparación a milisegundos,
 * la precisión del cursor ISO), de más nuevo a más viejo.
 */
/** una conversación o varias (el hilo del contacto, `inbox/contact-thread.ts`). */
const ofConversations = (target: string | readonly string[]) =>
  typeof target === 'string'
    ? eq(messages.conversationId, target)
    : inArray(messages.conversationId, [...target])

export async function messagesBefore(
  tx: Tx,
  conversationId: string | readonly string[],
  before: string | undefined,
  limit: number,
  /** ocultos «para mí» y destacados (`inbox-messages/decorate.ts`). */
  filter?: SQL,
): Promise<MessageRow[]> {
  return tx
    .select()
    .from(messages)
    .where(
      and(
        ofConversations(conversationId),
        filter,
        // con el cursor alineado al milisegundo, `date_trunc(ms, c) < X` equivale a
        // `c < X`; la segunda forma (redundante) es la que puede usar el índice como rango.
        before
          ? sql`date_trunc('milliseconds', ${messages.createdAt}) < ${new Date(before).toISOString()}::timestamptz
              and ${messages.createdAt} < ${new Date(before).toISOString()}::timestamptz`
          : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit + 1)
}

/** Todos los mensajes de un mismo milisegundo (más nuevo primero). */
export async function messagesAtMs(
  tx: Tx,
  conversationId: string | readonly string[],
  ms: string,
  filter?: SQL,
): Promise<MessageRow[]> {
  return tx
    .select()
    .from(messages)
    .where(
      and(
        ofConversations(conversationId),
        filter,
        sql`date_trunc('milliseconds', ${messages.createdAt}) = ${new Date(ms).toISOString()}::timestamptz`,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
}
