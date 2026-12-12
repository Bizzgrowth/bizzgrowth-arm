import {
  type GroupReadResult,
  type InboxGroupDetail,
  type InboxGroupItem,
  type InboxGroupList,
  type InboxGroupsQuery,
  MESSAGE_KINDS,
  MESSAGE_ROLES,
  type MessageKind,
  messagePreviewOf,
  redactContactText,
  roleHasPermission,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations } from '../../db/schema'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { upsertRead } from '../inbox/repo'
import { inboxSettingsOf } from '../inbox-messages/policy'
import { readMedia } from '../messaging/rich-message'
import { authorDisplayName, authorNames, readAuthor } from './author'
import * as repo from './repo'

/*
 * Grupos en la Bandeja: lista, panel del grupo y «leído». Todo con la RLS de quien mira;
 * con el interruptor apagado (`settings.inbox.show_groups`) la lista llega vacía (`enabled:
 * false`) y el grupo responde el 404 genérico, como si no existiera.
 */

const NOT_FOUND = 'Conversación'

const oneOf = <T extends string>(list: readonly T[], v: string | null | undefined, d: T): T =>
  v && (list as readonly string[]).includes(v) ? (v as T) : d

export async function groupsEnabled(tx: Tx, tenantId: string): Promise<boolean> {
  return (await inboxSettingsOf(tx, tenantId)).show_groups !== false
}

async function toItems(tx: Tx, scope: Scope, rows: repo.GroupListRow[]): Promise<InboxGroupItem[]> {
  const authors = rows.flatMap((r) => {
    const a = readAuthor(r.last?.author)
    return a ? [a] : []
  })
  const names = await authorNames(tx, authors)
  const readOnly = scope.auth.role === 'read_only'
  return rows.map((r) => {
    const last = r.last
    const author = readAuthor(last?.author)
    const kind = last?.kind ? oneOf<MessageKind>(MESSAGE_KINDS, last.kind, 'text') : null
    const preview = last
      ? messagePreviewOf({
          kind,
          content: last.content,
          media: readMedia({ media: last.media, mediaType: null, mediaUrl: null }),
          deletedAt: last.deleted ? 'x' : null,
        })
      : ''
    return {
      conversationId: r.conversationId,
      group: { id: r.groupId, name: r.name },
      lastMessage:
        last && r.lastMessageAt
          ? {
              preview: (readOnly ? redactContactText(preview) : preview).slice(0, 140),
              role: oneOf(MESSAGE_ROLES, last.role, 'user'),
              kind,
              authorName: author && !author.line ? authorDisplayName(author, names) : null,
              fromLine: author?.line ?? last.role !== 'user',
              at: r.lastMessageAt.toISOString(),
            }
          : null,
      unreadCount: Math.min(99, Math.max(0, r.unreadCount ?? 0)),
      copilot: r.copilot === true,
      numberId: r.numberId,
    }
  })
}

export async function listGroups(scope: Scope, q: InboxGroupsQuery): Promise<InboxGroupList> {
  return scope.db.read(async (tx) => {
    if (!(await groupsEnabled(tx, scope.auth.tenant.id))) return { enabled: false, items: [] }
    const rows = await repo.listGroups(tx, scope.auth.userId, q)
    return { enabled: true, items: await toItems(tx, scope, rows) }
  })
}

export async function getGroup(scope: Scope, id: string): Promise<InboxGroupDetail> {
  return scope.db.read(async (tx) => {
    if (!(await groupsEnabled(tx, scope.auth.tenant.id))) throw errors.notFound(NOT_FOUND)
    const row = await repo.findGroup(tx, scope.auth.userId, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    const [item] = await toItems(tx, scope, [row])
    if (!item) throw errors.notFound(NOT_FOUND)
    const people = await repo.participants(tx, id)
    const authors = people.flatMap((p) => {
      const a = readAuthor(p.author)
      return a ? [{ p, a }] : []
    })
    const names = await authorNames(
      tx,
      authors.map((x) => x.a),
    )
    // El enlace a Bandeja › Copiloto solo para quien puede verlo (administrador).
    const canCopilot = roleHasPermission(scope.auth.role, 'settings:manage')
    return {
      item,
      since: row.startedAt.toISOString(),
      copilotChat: canCopilot && row.copilot ? row.jid : null,
      participants: authors.map(({ p, a }) => ({
        key: a.key,
        name: authorDisplayName(a, names),
        phone: a.phone,
        team: a.userId ? 'user' : a.memberId ? 'member' : null,
        messages: p.messages,
        lastAt: p.lastAt.toISOString(),
      })),
    }
  })
}

export async function markGroupRead(scope: Scope, id: string): Promise<GroupReadResult> {
  return scope.db.run(async (tx) => {
    if (!(await groupsEnabled(tx, scope.auth.tenant.id))) throw errors.notFound(NOT_FOUND)
    if (!(await repo.groupConversation(tx, id))) throw errors.notFound(NOT_FOUND)
    const at = await upsertRead(tx, {
      userId: scope.auth.userId,
      conversationId: id,
      tenantId: scope.auth.tenant.id,
      at: sql`(select greatest(now(), coalesce(c.last_message_at, now()))
        from ${conversations} c where c.id = ${id}::uuid)`,
    })
    return { conversationId: id, lastReadAt: at.toISOString() }
  })
}
