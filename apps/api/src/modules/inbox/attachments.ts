import {
  type AttachmentsPage,
  type AttachmentsQuery,
  CONVERSATION_SEARCH_MAX,
  type ConversationSearch,
  type ConversationSearchQuery,
  MESSAGE_ROLES,
  type MessageRole,
  type ProfileAttachmentTab,
  redactContactText,
} from '@inmobiliaria/contracts'
import { and, count, desc, inArray, isNotNull, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { messages } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { contactConversationIds } from './contact-thread'
import * as repo from './repo'
import { filtersOf } from './service'

/*
 * Lo enviado y recibido en UNA conversación, como las pestañas del perfil de WhatsApp:
 * Multimedia (fotos y videos), Documentos (documentos y audios) y Enlaces (mensajes con URL),
 * paginado por cursor (`created_at`, `id`), más la búsqueda de texto dentro del chat. Lee lo que ya
 * guarda el pipeline (`messages.media_url` / `media_type`; puede sumar metadatos: este
 * módulo solo necesita esas dos columnas). Para solo lectura, los teléfonos y correos que traiga
 * el texto se enmascaran (como la vista previa de la bandeja).
 * «una conversación» = el hilo del contacto (ella y sus conversaciones anteriores).
 */

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi
const URL_SQL = '(https?://)'

const KIND_COND: Record<ProfileAttachmentTab, SQL> = {
  media: and(isNotNull(messages.mediaUrl), inArray(messages.mediaType, ['image', 'video'])) as SQL,
  documents: and(
    isNotNull(messages.mediaUrl),
    inArray(messages.mediaType, ['document', 'audio']),
  ) as SQL,
  links: sql`${messages.content} ~* ${URL_SQL}`,
}

const roleOf = (r: string): MessageRole =>
  (MESSAGE_ROLES as readonly string[]).includes(r) ? (r as MessageRole) : 'user'

async function assertVisible(tx: Tx, scope: Scope, id: string) {
  const row = await repo.inboxRow(tx, id, filtersOf(scope))
  if (!row) throw errors.notFound('Conversación')
  return row
}

const at = sql<string>`to_char(${messages.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

function decode(cursor: string): { at: string; id: string } | null {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/i.exec(raw)
  return m?.[1] && m[2] ? { at: m[1], id: m[2] } : null
}

export function listAttachments(
  scope: Scope,
  id: string,
  q: AttachmentsQuery,
): Promise<AttachmentsPage> {
  const after = q.cursor ? decode(q.cursor) : null
  if (q.cursor && !after) {
    throw errors.validation('Cursor inválido', [{ path: ['cursor'], message: 'Cursor inválido' }])
  }
  const mask = scope.auth.role === 'read_only'
  return scope.db.read(async (tx) => {
    await assertVisible(tx, scope, id)
    const ids = await contactConversationIds(tx, id)
    const rows = await tx
      .select({ m: messages, at })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, ids),
          KIND_COND[q.kind],
          after
            ? sql`(${messages.createdAt}, ${messages.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(q.limit + 1)
    const page = rows.slice(0, q.limit)
    const last = page.at(-1)
    return {
      items: page.map(({ m }) => {
        const text = mask ? redactContactText(m.content) : m.content
        return {
          messageId: m.id,
          role: roleOf(m.role),
          at: m.createdAt.toISOString(),
          mediaType: q.kind === 'links' ? null : m.mediaType,
          mediaUrl: q.kind === 'links' ? null : m.mediaUrl,
          text,
          urls: q.kind === 'links' ? [...new Set(m.content.match(URL_RE) ?? [])].slice(0, 10) : [],
        }
      }),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.at}|${last.m.id}`).toString('base64url')
          : null,
    }
  })
}

/** Conteos de las tres pestañas (perfil). */
export async function attachmentCounts(tx: Tx, conversationId: string) {
  const ids = await contactConversationIds(tx, conversationId)
  const of = async (kind: ProfileAttachmentTab) => {
    const [r] = await tx
      .select({ n: count() })
      .from(messages)
      .where(and(inArray(messages.conversationId, ids), KIND_COND[kind]))
    return r?.n ?? 0
  }
  return { media: await of('media'), documents: await of('documents'), links: await of('links') }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

function snippetOf(text: string, q: string): string {
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0 || text.length <= 160) return text.slice(0, 160)
  const start = Math.max(0, i - 50)
  const out = text.slice(start, start + 160)
  return `${start > 0 ? '…' : ''}${out}${start + 160 < text.length ? '…' : ''}`
}

export function searchConversation(
  scope: Scope,
  id: string,
  q: ConversationSearchQuery,
): Promise<ConversationSearch> {
  const mask = scope.auth.role === 'read_only'
  return scope.db.read(async (tx) => {
    await assertVisible(tx, scope, id)
    const ids = await contactConversationIds(tx, id)
    const rows = await tx
      .select({
        id: messages.id,
        role: messages.role,
        content: messages.content,
        at: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, ids),
          sql`${messages.content} ilike ${`%${escapeLike(q.q)}%`}`,
          sql`${messages.role} <> 'system'`,
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(CONVERSATION_SEARCH_MAX + 1)
    return {
      items: rows.slice(0, CONVERSATION_SEARCH_MAX).map((r) => {
        const text = mask ? redactContactText(r.content) : r.content
        return {
          messageId: r.id,
          role: roleOf(r.role),
          at: r.at.toISOString(),
          snippet: snippetOf(text, q.q),
        }
      }),
      truncated: rows.length > CONVERSATION_SEARCH_MAX,
    }
  })
}
