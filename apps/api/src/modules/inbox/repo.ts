import type { InboxCountsQuery, InboxQuery } from '@inmobiliaria/contracts'
import { and, count, eq, isNotNull, isNull, ne, not, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../../db/client'
import { matchesSearch, searchColumn } from '../../db/ops/text-search'
import {
  contactBlocks,
  conversationLabels,
  conversationReads,
  conversations,
  inboxLabels,
  leads,
  messages,
  users,
  whatsappChannels,
  whatsappNumbers,
} from '../../db/schema'
import { contactConversation, withLead } from '../messaging/conversation-kind'
import { avatarVersionExpr } from './avatar-url'
import { latestOfContactExpr } from './contact-thread'

/*
 * Consultas de la bandeja (CANALES-Y-BANDEJA.md §6.1–6.2). Todo dentro de la transacción del
 * usuario (RLS): `conversation_reads` solo devuelve las filas del propio usuario. El orden es el
 * del índice `idx_conversations_inbox_open` (last_message_at DESC NULLS LAST, id DESC); las
 * conversaciones sin mensajes no aparecen (no hay nada que leer ni responder).
 */

const inboundVia = alias(whatsappChannels, 'inbound_via')
const activeVia = alias(whatsappChannels, 'active_via')

/**
 * "Sin leer" del usuario actual: entró algo del cliente después de su última lectura, o lo marcó
 * "no leído".
 */
const unreadExpr = sql<boolean>`((${conversations.lastInboundAt} is not null and ${conversations.lastInboundAt} > coalesce(${conversationReads.lastReadAt}, '-infinity'::timestamptz)) or coalesce(${conversationReads.markedUnread}, false))`

/** archivado por mí y sin entrantes después (si el cliente escribe, vuelve a la lista). */
export const archivedExpr = sql<boolean>`(${conversationReads.archivedAt} is not null and (${conversations.lastInboundAt} is null or ${conversations.lastInboundAt} <= ${conversationReads.archivedAt}))`

/** fijado por mí. */
export const pinnedExpr = sql<boolean>`(${conversationReads.pinnedAt} is not null)`

/** identidad del contacto en su canal (la de `contact_blocks.contact_id`). */
export const contactIdExpr = sql<string>`(case when ${leads.channel} = 'whatsapp' then ${leads.phone} else ${leads.channelUserId} end)`

/** contacto bloqueado en la bandeja. */
export const blockedExpr = sql<boolean>`exists (select 1 from ${contactBlocks} b
  where b.tenant_id = ${conversations.tenantId} and b.channel = ${leads.channel}
    and b.contact_id = ${contactIdExpr})`

/** etiquetas del chat (pocas por chat; JSON ordenado por nombre). */
const labelsExpr = sql<{ id: string; name: string; color: string }[]>`(select coalesce(
  json_agg(json_build_object('id', l.id, 'name', l.name, 'color', l.color) order by lower(l.name)),
  '[]'::json) from ${conversationLabels} cl join ${inboxLabels} l on l.id = cl.label_id
  where cl.conversation_id = ${conversations.id})`

/**
 * el Empleado IA dejó de atenderla por SPAM. Como los archivados: fuera de «Todas» y de los
 * demás chips (salvo al buscar); se ven con su filtro «Spam».
 */
export const spamExpr = sql<boolean>`(${conversations.botPaused} and ${conversations.botPausedReason} = 'spam')`

/** el chat es con un CONTACTO (el equipo escribió primero y aún no responde: no es lead). */
export const contactExpr = sql<boolean>`(${leads.leadSince} is null)`

const mineExpr = (me: string) =>
  sql<boolean>`(${conversations.takenBy} = ${me}::uuid or ${leads.assignedTo} = ${me}::uuid)`

/** Fecha del último mensaje con precisión de microsegundos (el cursor no pierde filas). */
const cursorAtExpr = sql<string>`to_char(${conversations.lastMessageAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

/** Estado de entrega del último mensaje (índice `idx_messages_conversation_created`). */
const lastDeliveryExpr = sql<string | null>`(select m.delivery_status from ${messages} m
  where m.conversation_id = ${conversations.id} and m.tenant_id = ${conversations.tenantId}
  order by m.created_at desc, m.id desc limit 1)`

export const inboxColumns = {
  c: conversations,
  cursorAt: cursorAtExpr,
  leadName: leads.name,
  leadPhone: leads.phone,
  leadChannelHandle: leads.channelHandle,
  leadChannel: leads.channel,
  leadAssignedTo: leads.assignedTo,
  leadIsContact: contactExpr,
  /** versión de la miniatura guardada (null = sin foto). */
  avatarVersion: avatarVersionExpr,
  takenByName: users.fullName,
  numberId: inboundVia.numberId,
  inboundProvider: inboundVia.provider,
  activeProvider: activeVia.provider,
  lastDelivery: lastDeliveryExpr,
  unread: unreadExpr,
  pinned: pinnedExpr,
  archived: archivedExpr,
  blocked: blockedExpr,
  labels: labelsExpr,
}

/** la fila de la bandeja es SIEMPRE de un contacto (unión con `leads`): su lead no es nulo. */
export type InboxRow = {
  c: typeof conversations.$inferSelect & { leadId: string }
  cursorAt: string | null
  leadName: string | null
  leadPhone: string | null
  leadChannelHandle: string | null
  leadChannel: string
  leadAssignedTo: string | null
  leadIsContact: boolean
  avatarVersion: string | null
  takenByName: string | null
  numberId: string | null
  inboundProvider: string | null
  activeProvider: string | null
  lastDelivery: string | null
  unread: boolean
  pinned: boolean
  archived: boolean
  blocked: boolean
  labels: { id: string; name: string; color: string }[] | null
}

/** Filas de `base` (unión INTERNA con `leads`: ninguna es de un grupo). */
const contactRows = <T extends { c: { leadId: string | null } }>(rows: T[]) =>
  rows as (T & { c: T['c'] & { leadId: string } })[]

function base(tx: Tx, me: string) {
  return tx
    .select(inboxColumns)
    .from(conversations)
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .leftJoin(users, eq(users.id, conversations.takenBy))
    .leftJoin(inboundVia, eq(inboundVia.id, conversations.lastInboundChannelId))
    .leftJoin(whatsappNumbers, eq(whatsappNumbers.id, inboundVia.numberId))
    .leftJoin(activeVia, eq(activeVia.id, whatsappNumbers.activeChannelId))
    .leftJoin(
      conversationReads,
      and(eq(conversationReads.conversationId, conversations.id), eq(conversationReads.userId, me)),
    )
}

export interface ListFilters {
  me: string
  /** Condición extra de visibilidad (opción "solo las asignadas", `visibility.ts`). */
  visibility?: SQL
  /** los fijados van aparte (arriba, fuera del cursor). */
  pinned?: 'only' | 'exclude'
}

/** Condiciones de canal y bandeja (las comparten la lista y los conteos). */
function scopeConds(q: InboxCountsQuery): SQL[] {
  // los chats eliminados (borrado lógico) no aparecen en la bandeja. una fila por
  // contacto, la de su conversación más reciente (`contact-thread.ts`); los filtros y contadores
  // se aplican a esa fila.
  const conds: SQL[] = [
    isNotNull(conversations.lastMessageAt),
    isNull(conversations.deletedAt),
    latestOfContactExpr,
  ]
  if (q.channel) conds.push(eq(leads.channel, q.channel))
  if (q.numberId) conds.push(eq(inboundVia.numberId, q.numberId))
  return conds
}

const flag = (v: 'true' | 'false' | undefined, expr: SQL) =>
  v === undefined ? undefined : v === 'true' ? expr : not(expr)

/** «Spam» solo con su filtro; también se ven al buscar y en archivados o bloqueados. */
function spamCond(q: InboxQuery): SQL | undefined {
  if (q.spam === 'true') return spamExpr
  if (q.spam === 'false') return not(spamExpr)
  return q.q || q.archived === 'true' || q.blocked === 'true' ? undefined : not(spamExpr)
}

function listConds(q: InboxQuery, f: ListFilters): SQL | undefined {
  const conds: (SQL | undefined)[] = [
    ...scopeConds(q),
    f.visibility,
    // por defecto TODAS (las cerradas por inactividad no desaparecen: solo archivar o eliminar).
    q.status === 'closed'
      ? eq(conversations.status, 'closed')
      : q.status === 'open'
        ? ne(conversations.status, 'closed')
        : undefined,
    q.bot === 'paused' ? eq(conversations.botPaused, true) : undefined,
    q.bot === 'active' ? eq(conversations.botPaused, false) : undefined,
    flag(q.unread, unreadExpr),
    flag(q.escalated, sql`${conversations.status} = 'escalated'`),
    flag(q.mine, mineExpr(f.me)),
    q.q ? matchesSearch([searchColumn(leads)], q.q, { digits: true }) : undefined,
    // los archivados solo con su filtro (o al buscar, como WhatsApp).
    q.archived === 'true' ? archivedExpr : q.q ? undefined : not(archivedExpr),
    flag(q.blocked, blockedExpr),
    spamCond(q),
    flag(q.contacts, contactExpr),
    q.labelId
      ? sql`exists (select 1 from ${conversationLabels} cl where cl.conversation_id = ${conversations.id} and cl.label_id = ${q.labelId}::uuid)`
      : undefined,
    f.pinned === 'only' ? pinnedExpr : f.pinned === 'exclude' ? not(pinnedExpr) : undefined,
  ]
  return and(...conds)
}

/** Cursor opaco `<last_message_at µs>|<id>` en base64url. */
export function encodeCursor(row: InboxRow): string | null {
  if (!row.cursorAt) return null
  return Buffer.from(`${row.cursorAt}|${row.c.id}`).toString('base64url')
}

export function decodeCursor(cursor: string): { at: string; id: string } | null {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/i.exec(raw)
  return m?.[1] && m[2] ? { at: m[1], id: m[2] } : null
}

export async function listInbox(
  tx: Tx,
  q: InboxQuery,
  f: ListFilters,
  after: { at: string; id: string } | null,
): Promise<InboxRow[]> {
  const where = and(
    listConds(q, f),
    after
      ? sql`(${conversations.lastMessageAt}, ${conversations.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
      : undefined,
  )
  return base(tx, f.me)
    .where(where)
    .orderBy(sql`${conversations.lastMessageAt} desc nulls last`, sql`${conversations.id} desc`)
    .limit(q.limit + 1)
    .then(contactRows)
}

export async function inboxRow(tx: Tx, id: string, f: ListFilters): Promise<InboxRow | null> {
  const [row] = await base(tx, f.me)
    .where(and(eq(conversations.id, id), isNull(conversations.deletedAt), f.visibility))
    .limit(1)
    .then(contactRows)
  return row ?? null
}

/** Tope de cada conteo (la UI muestra "99+"). */
export const COUNT_CAP = 99

async function cappedCount(tx: Tx, me: string, where: SQL | undefined): Promise<number> {
  const sub = tx
    .select({ one: sql`1` })
    .from(conversations)
    .innerJoin(leads, eq(leads.id, conversations.leadId))
    .leftJoin(inboundVia, eq(inboundVia.id, conversations.lastInboundChannelId))
    .leftJoin(
      conversationReads,
      and(eq(conversationReads.conversationId, conversations.id), eq(conversationReads.userId, me)),
    )
    .where(where)
    .limit(COUNT_CAP)
    .as('capped')
  const [row] = await tx.select({ n: count() }).from(sub)
  return row?.n ?? 0
}

export async function inboxCounts(tx: Tx, q: InboxCountsQuery, f: ListFilters) {
  const scoped = and(...scopeConds(q), f.visibility)
  const open = and(scoped, not(archivedExpr), not(spamExpr))
  const of = (extra?: SQL, where: SQL | undefined = open) =>
    cappedCount(tx, f.me, and(where, extra))
  return {
    all: await of(),
    unread: await of(unreadExpr),
    mine: await of(mineExpr(f.me)),
    escalated: await of(sql`${conversations.status} = 'escalated'`),
    paused: await of(eq(conversations.botPaused, true)),
    archived: await of(archivedExpr, scoped),
    blocked: await of(blockedExpr, scoped),
    contacts: await of(contactExpr),
    spam: await of(spamExpr, scoped),
  }
}

/** Conversación de un CONTACTO (con bloqueo) para tomar/soltar; una de grupo no existe aquí. */
export async function lockConversation(tx: Tx, id: string) {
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
  const [found] = await tx
    .update(conversations)
    .set(values)
    .where(and(eq(conversations.id, id), contactConversation))
    .returning()
  const row = withLead(found)
  if (!row) throw new Error('Conversación no actualizada')
  return row
}

export async function userName(tx: Tx, id: string): Promise<string | null> {
  const [u] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, id))
  return u?.name ?? null
}

/** Marca leído hasta el último mensaje (nunca retrocede). */
export async function upsertRead(
  tx: Tx,
  v: { userId: string; conversationId: string; tenantId: string; at: SQL },
): Promise<Date> {
  const [row] = await tx
    .insert(conversationReads)
    .values({
      userId: v.userId,
      conversationId: v.conversationId,
      tenantId: v.tenantId,
      lastReadAt: v.at,
    })
    .onConflictDoUpdate({
      target: [conversationReads.userId, conversationReads.conversationId],
      set: {
        lastReadAt: sql`greatest(${conversationReads.lastReadAt}, excluded.last_read_at)`,
        markedUnread: false,
      },
    })
    .returning({ at: conversationReads.lastReadAt })
  if (!row) throw new Error('No se pudo marcar como leída')
  return row.at
}

/**
 * estado personal (fijar, archivar, no leído). Una fila nueva NO marca la conversación como
 * leída (`last_read_at = -infinity`).
 */
export async function upsertPersonal(
  tx: Tx,
  v: { userId: string; conversationId: string; tenantId: string },
  set: Partial<
    Pick<typeof conversationReads.$inferInsert, 'pinnedAt' | 'archivedAt' | 'markedUnread'>
  >,
): Promise<void> {
  await tx
    .insert(conversationReads)
    .values({ ...v, lastReadAt: sql`'-infinity'::timestamptz`, ...set })
    .onConflictDoUpdate({
      target: [conversationReads.userId, conversationReads.conversationId],
      set,
    })
}

/** cuántos chats tengo fijados (tope `INBOX_MAX_PINNED`). */
export async function pinnedCount(tx: Tx, me: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(conversationReads)
    .innerJoin(conversations, eq(conversations.id, conversationReads.conversationId))
    .where(
      and(
        eq(conversationReads.userId, me),
        isNotNull(conversationReads.pinnedAt),
        isNull(conversations.deletedAt),
      ),
    )
  return row?.n ?? 0
}
