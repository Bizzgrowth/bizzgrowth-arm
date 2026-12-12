import { and, desc, eq, isNotNull, isNull, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { matchesSearch } from '../../db/ops/text-search'
import {
  aiAlertTargets,
  conversationReads,
  conversations,
  messages,
  whatsappChannels,
  whatsappGroups,
} from '../../db/schema'

/*
 * Consultas de los GRUPOS en la Bandeja, dentro de la transacción del usuario (RLS por
 * inmobiliaria: otra inmobiliaria no existe). `conversation_reads` solo devuelve las filas propias
 * (no leídos por persona). Pocos grupos por inmobiliaria: sin cursor (tope 100, los más recientes).
 */

export const GROUP_LIST_LIMIT = 100
const UNREAD_CAP = 99

/** Mensajes de participantes después de mi última lectura (tope 99, por el índice del hilo). */
const unreadCountExpr = sql<number>`(select count(*)::int from (select 1 from ${messages} m
  where m.conversation_id = ${conversations.id} and m.tenant_id = ${conversations.tenantId}
    and m.role = 'user'
    and m.created_at > coalesce(${conversationReads.lastReadAt}, '-infinity'::timestamptz)
  limit ${UNREAD_CAP}) x)`

/** Último mensaje del grupo (tipo, autor y contenido para la vista previa). */
const lastExpr = sql<{
  kind: string | null
  role: string
  content: string
  media: unknown
  author: unknown
  deleted: boolean
} | null>`(select json_build_object('kind', m.kind, 'role', m.role, 'content', left(m.content, 200),
    'media', m.media, 'author', m.author, 'deleted', m.deleted_at is not null)
  from ${messages} m
  where m.conversation_id = ${conversations.id} and m.tenant_id = ${conversations.tenantId}
    and m.hidden_at is null
  order by m.created_at desc, m.id desc limit 1)`

/** ¿Es un grupo del copiloto? (Avisos con el tema `copilot`; la RLS solo se lo deja ver al admin) */
const copilotExpr = sql<boolean>`exists (select 1 from ${aiAlertTargets} t
  where t.tenant_id = ${conversations.tenantId} and t.kind = 'group' and t.enabled
    and t.value = ${whatsappGroups.jid} and 'copilot' = any(t.topics))`

export const groupColumns = {
  conversationId: conversations.id,
  tenantId: conversations.tenantId,
  startedAt: conversations.startedAt,
  lastMessageAt: conversations.lastMessageAt,
  groupId: whatsappGroups.id,
  name: whatsappGroups.name,
  jid: whatsappGroups.jid,
  numberId: whatsappChannels.numberId,
  unreadCount: unreadCountExpr,
  last: lastExpr,
  copilot: copilotExpr,
}

export type GroupListRow = {
  conversationId: string
  tenantId: string
  startedAt: Date
  lastMessageAt: Date | null
  groupId: string
  name: string | null
  jid: string
  numberId: string | null
  unreadCount: number
  last: {
    kind: string | null
    role: string
    content: string
    media: unknown
    author: unknown
    deleted: boolean
  } | null
  copilot: boolean
}

function base(tx: Tx, me: string) {
  return tx
    .select(groupColumns)
    .from(conversations)
    .innerJoin(whatsappGroups, eq(whatsappGroups.id, conversations.groupId))
    .leftJoin(whatsappChannels, eq(whatsappChannels.id, whatsappGroups.channelId))
    .leftJoin(
      conversationReads,
      and(eq(conversationReads.conversationId, conversations.id), eq(conversationReads.userId, me)),
    )
}

const visible = (): SQL[] => [
  isNotNull(conversations.groupId),
  isNotNull(conversations.lastMessageAt),
  isNull(conversations.deletedAt),
]

export async function listGroups(
  tx: Tx,
  me: string,
  q: { q?: string; unread?: 'true' | 'false' },
): Promise<GroupListRow[]> {
  const conds: (SQL | undefined)[] = [
    ...visible(),
    q.q
      ? matchesSearch([sql`public.search_normalize(coalesce(${whatsappGroups.name}, ''))`], q.q)
      : undefined,
    q.unread === 'true' ? sql`${unreadCountExpr} > 0` : undefined,
  ]
  return base(tx, me)
    .where(and(...conds))
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
    .limit(GROUP_LIST_LIMIT)
}

export async function findGroup(tx: Tx, me: string, id: string): Promise<GroupListRow | null> {
  const [row] = await base(tx, me)
    .where(and(eq(conversations.id, id), ...visible()))
    .limit(1)
  return row ?? null
}

/** Conversación de grupo (sin bloquear): lo que necesitan responder y marcar leído. */
export async function groupConversation(tx: Tx, id: string) {
  const [row] = await tx
    .select({ conv: conversations, group: whatsappGroups })
    .from(conversations)
    .innerJoin(whatsappGroups, eq(whatsappGroups.id, conversations.groupId))
    .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
    .limit(1)
  return row ?? null
}

/** Participantes conocidos: autores de mensajes del grupo (no la línea), los más recientes primero. */
export async function participants(tx: Tx, conversationId: string) {
  const key = sql<string>`${messages.author}->>'key'`
  return tx
    .select({
      key,
      lastAt: sql<Date>`max(${messages.createdAt})`.mapWith((v: string | Date) => new Date(v)),
      messages: sql<number>`count(*)::int`,
      author: sql<unknown>`(array_agg(${messages.author} order by ${messages.createdAt} desc))[1]`,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        isNotNull(messages.author),
        sql`coalesce((${messages.author}->>'line')::boolean, false) = false`,
      ),
    )
    .groupBy(key)
    .orderBy(desc(sql`max(${messages.createdAt})`))
    .limit(200)
}
