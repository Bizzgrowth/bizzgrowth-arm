import {
  type Message,
  type MessageListQuery,
  messagePreviewOf,
  roleHasPermission,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { messageStars, messages } from '../../db/schema'
import type { Scope } from '../../lib/scope'
import { groupFieldsOf } from '../inbox-groups/decorate'
import { toMessage } from '../leads/mappers'
import { tracesForMessages } from '../messaging/assistant-activity/trace'
import { kindOf, readMedia, withholdRemoved } from '../messaging/rich-message'
import { canSeeRemoved, inboxSettingsOf } from './policy'
import { revisionsByMessage, toRevision, userNames } from './revisions'

/*
 * Mensajes para quien mira la Bandeja: cita resuelta (vista previa del original),
 * estrella PERSONAL, historial de ediciones/eliminaciones con nombres y, para lo eliminado u
 * oculto, el contenido SOLO si Configuración › Bandeja deja que este rol lo vea (por defecto todo
 * el equipo). Lo oculto «para mí» ya no desaparece: queda como marca expandible. la traza
 * del turno del Empleado IA (plegada en la Bandeja), en su respuesta o en el mensaje del cliente.
 */

type MessageRow = typeof messages.$inferSelect

export const canModerate = (scope: Scope) =>
  roleHasPermission(scope.auth.role, 'conversations:moderate')

/** Condición extra del historial: destacados (lo oculto se lista para todos, como marca). */
export function messageListFilter(scope: Scope, q: MessageListQuery): SQL | undefined {
  const parts: SQL[] = []
  if (q.starred === 'true') {
    parts.push(
      sql`exists (select 1 from ${messageStars} s where s.message_id = ${messages.id}
        and s.user_id = ${scope.auth.userId}::uuid)`,
    )
  }
  return parts.length ? and(...parts) : undefined
}

export async function decorateMessages(
  tx: Tx,
  scope: Scope,
  rows: MessageRow[],
): Promise<Message[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const replyIds = [...new Set(rows.flatMap((r) => (r.replyToId ? [r.replyToId] : [])))]
  const [stars, quotedRows] = await Promise.all([
    tx
      .select({ id: messageStars.messageId })
      .from(messageStars)
      .where(and(eq(messageStars.userId, scope.auth.userId), inArray(messageStars.messageId, ids))),
    replyIds.length
      ? tx
          .select({
            id: messages.id,
            role: messages.role,
            content: messages.content,
            kind: messages.kind,
            media: messages.media,
            mediaUrl: messages.mediaUrl,
            mediaType: messages.mediaType,
            deletedAt: messages.deletedAt,
            author: messages.author,
          })
          .from(messages)
          .where(inArray(messages.id, replyIds))
      : Promise.resolve([]),
  ])
  const starred = new Set(stars.map((s) => s.id))
  const quoted = new Map(quotedRows.map((q) => [q.id, q]))
  const traced = rows.filter((r) => r.editedAt || r.deletedAt || r.hiddenAt).map((r) => r.id)
  const [settings, history, turnTraces, group] = await Promise.all([
    inboxSettingsOf(tx, scope.auth.tenant.id),
    revisionsByMessage(tx, traced),
    // traza interna del Empleado IA (misma RLS y permiso que los mensajes).
    tracesForMessages(tx, ids),
    // autor de cada mensaje de un grupo y la marca del copiloto (solo administradores).
    groupFieldsOf(tx, rows, quotedRows),
  ])
  const names = await userNames(tx, [
    ...history.userIds,
    ...rows.flatMap((r) => [r.deletedByUserId, r.hiddenBy]),
  ])
  const seeRemoved = canSeeRemoved(scope.auth.role, settings.deleted_content_visibility)
  return rows.map((row) => {
    const msg = toMessage(row)
    const q = row.replyToId ? quoted.get(row.replyToId) : undefined
    if (q) {
      const kind = kindOf(q)
      const media = readMedia(q)
      msg.quoted = {
        id: q.id,
        preview: messagePreviewOf({
          kind,
          content: q.content,
          media,
          deletedAt: q.deletedAt?.toISOString() ?? null,
        }).slice(0, 200),
        kind,
        fromCustomer: q.role === 'user',
        ...(group.quoteNames.has(q.id) ? { authorName: group.quoteNames.get(q.id) ?? null } : {}),
      }
    }
    msg.starred = starred.has(row.id)
    const revs = history.byMessage.get(row.id)
    if (revs) msg.revisions = revs.map((r) => toRevision(r, names))
    msg.deletedByName = row.deletedByUserId ? (names.get(row.deletedByUserId) ?? null) : null
    msg.hiddenByName = row.hiddenBy ? (names.get(row.hiddenBy) ?? null) : null
    // transcripciones y lo que la IA entendió, solo si la inmobiliaria quiere verlas.
    if (!settings.show_transcripts && msg.media && (msg.media.transcript || msg.media.aiSummary)) {
      msg.media = { ...msg.media, transcript: null, aiSummary: null }
    }
    const turnTrace = turnTraces.get(row.id)
    if (turnTrace) msg.assistantTrace = turnTrace
    const g = group.fields.get(row.id)
    if (g) {
      msg.groupAuthor = g.author
      msg.copilot = g.copilot
    }
    return withholdRemoved(msg, seeRemoved)
  })
}

/** Un mensaje decorado (respuestas de las acciones). */
export async function decorateOne(tx: Tx, scope: Scope, row: MessageRow): Promise<Message> {
  const [msg] = await decorateMessages(tx, scope, [row])
  if (!msg) throw new Error('mensaje sin decorar')
  return msg
}
