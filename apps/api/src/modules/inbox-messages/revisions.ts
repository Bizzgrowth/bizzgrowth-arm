import {
  MESSAGE_DELETED_VIA,
  type MessageDeletedVia,
  type MessageRevision,
} from '@inmobiliaria/contracts'
import { asc, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { messageRevisions, users } from '../../db/schema'

/*
 * Historial de un mensaje: cada edición, eliminación, ocultado y restauración con el texto
 * ANTERIOR, quién (cliente o equipo, con nombre si fue desde el CRM), cuándo y por qué vía. Lo ve
 * todo el equipo; el contenido de lo eliminado/oculto, según Configuración › Bandeja (la retención
 * la aplica `withholdRemoved` sobre el mensaje ya decorado).
 */

const VIA = new Set<string>(MESSAGE_DELETED_VIA)

/** Nombres de usuarios del tenant (RLS: solo los propios). */
export async function userNames(tx: Tx, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))]
  if (unique.length === 0) return new Map<string, string>()
  const rows = await tx
    .select({ id: users.id, name: users.fullName })
    .from(users)
    .where(inArray(users.id, unique))
  return new Map(rows.map((r) => [r.id, r.name]))
}

type RevisionRow = typeof messageRevisions.$inferSelect

export function toRevision(r: RevisionRow, names: Map<string, string>): MessageRevision {
  return {
    id: r.id,
    content: r.content,
    action: r.action as MessageRevision['action'],
    by: r.actor === 'customer' ? 'customer' : 'team',
    via: VIA.has(r.via ?? '') ? (r.via as MessageDeletedVia) : null,
    userId: r.actorUserId,
    userName: r.actorUserId ? (names.get(r.actorUserId) ?? null) : null,
    at: r.createdAt.toISOString(),
  }
}

/** Historial de varios mensajes a la vez (decorar una página del hilo: una sola consulta). */
export async function revisionsByMessage(
  tx: Tx,
  messageIds: string[],
): Promise<{ byMessage: Map<string, RevisionRow[]>; userIds: string[] }> {
  const byMessage = new Map<string, RevisionRow[]>()
  if (messageIds.length === 0) return { byMessage, userIds: [] }
  const rows = await tx
    .select()
    .from(messageRevisions)
    .where(inArray(messageRevisions.messageId, messageIds))
    .orderBy(asc(messageRevisions.createdAt))
  for (const r of rows) {
    const list = byMessage.get(r.messageId) ?? []
    list.push(r)
    byMessage.set(r.messageId, list)
  }
  return { byMessage, userIds: rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])) }
}
