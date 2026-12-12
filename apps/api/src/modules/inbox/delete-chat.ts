import type { Deleted, DeletedConversation, InboxItem } from '@inmobiliaria/contracts'
import { and, desc, eq, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm'
import { conversations, leads, users } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { contactConversation, withLead } from '../messaging/conversation-kind'
import * as repo from './repo'
import { filtersOf, itemIn, publishTaken } from './service'

/*
 * "Eliminar chat" = borrado LÓGICO para el CRM (CANALES-Y-BANDEJA.md §14.6):
 *  - el chat desaparece de la bandeja de todos (`deleted_at`, `deleted_by`) y se cierra: si el
 *    cliente vuelve a escribir, empieza una conversación nueva (el lead no se toca);
 *  - queda en la auditoría y un admin lo recupera (lista "Chats eliminados");
 *  - NO borra datos personales: el borrado real lo hace la supresión por solicitud del titular
 *    (Ley 1581, `data-rights`), que sí elimina mensajes y datos y no se puede deshacer.
 * Por eso no hay "vaciar chat": borrar mensajes sueltos rompería la evidencia de la atención (y de
 * la autorización) sin cumplir la supresión; para eso está la solicitud del titular.
 *
 * (un chat por persona): eliminar quita TODAS las conversaciones del contacto (si no, la
 * anterior volvería a aparecer como su fila) con la MISMA marca `deleted_at`; recuperar devuelve
 * las que se eliminaron juntas y la lista de eliminados muestra una fila por eliminación.
 */

export function deleteConversation(scope: Scope, id: string, now: Date): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const row = await repo.inboxRow(tx, id, filtersOf(scope))
    if (!row) throw errors.notFound('Conversación')
    const rows = await tx
      .update(conversations)
      .set({
        deletedAt: now,
        deletedBy: scope.auth.userId,
        status: 'closed',
        endedAt: sql`coalesce(${conversations.endedAt}, ${now.toISOString()}::timestamptz)`,
        takenBy: null,
        takenAt: null,
      })
      .where(
        or(
          eq(conversations.id, id),
          and(eq(conversations.leadId, row.c.leadId), isNull(conversations.deletedAt)),
        ),
      )
      .returning()
    await audit(tx, scope, {
      action: 'conversation.deleted',
      entity: 'conversation',
      entityId: id,
      diff: {
        leadId: row.c.leadId,
        status: row.c.status,
        ...(rows.length > 1 ? { previous: rows.filter((r) => r.id !== id).map((r) => r.id) } : {}),
      },
    })
    for (const after of rows) await publishTaken(tx, scope, after)
    return { id, deleted: true as const }
  })
}

export function restoreConversation(scope: Scope, id: string, now: Date): Promise<InboxItem> {
  return scope.db.run(async (tx) => {
    const [found] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), isNotNull(conversations.deletedAt), contactConversation))
      .limit(1)
      .for('update')
    const conv = withLead(found)
    if (!conv) throw errors.notFound('Conversación')
    // las del mismo contacto eliminadas en el mismo momento vuelven juntas (cerradas); la
    // pedida es la que puede volver abierta.
    const together = await tx
      .update(conversations)
      .set({ deletedAt: null, deletedBy: null })
      .where(
        and(
          eq(conversations.leadId, conv.leadId),
          ne(conversations.id, id),
          eq(conversations.deletedAt, conv.deletedAt ?? new Date(0)),
        ),
      )
      .returning()
    for (const r of together) await publishTaken(tx, scope, r)
    // Si el cliente ya abrió otra conversación, la recuperada vuelve como cerrada (una abierta
    // por lead).
    const [other] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.leadId, conv.leadId),
          ne(conversations.id, id),
          ne(conversations.status, 'closed'),
          isNull(conversations.deletedAt),
          notInArray(
            conversations.id,
            together.map((r) => r.id),
          ),
        ),
      )
      .limit(1)
    const [after] = await tx
      .update(conversations)
      .set({
        deletedAt: null,
        deletedBy: null,
        status: other ? 'closed' : 'active',
        endedAt: other ? conv.endedAt : null,
      })
      .where(eq(conversations.id, id))
      .returning()
    await audit(tx, scope, {
      action: 'conversation.restored',
      entity: 'conversation',
      entityId: id,
      diff: {
        leadId: conv.leadId,
        deletedAt: conv.deletedAt?.toISOString() ?? null,
        ...(together.length ? { previous: together.map((r) => r.id) } : {}),
      },
    })
    if (after) await publishTaken(tx, scope, after)
    return itemIn(tx, scope, id, now)
  })
}

export function listDeleted(scope: Scope): Promise<{ items: DeletedConversation[] }> {
  return scope.db.read(async (tx) => {
    // una fila por eliminación (las conversaciones de un contacto eliminadas juntas): la más
    // reciente de cada grupo, que es la que se recupera.
    const rows = await tx
      .selectDistinctOn([conversations.leadId, conversations.deletedAt], {
        c: conversations,
        name: leads.name,
        phone: leads.phone,
        by: users.fullName,
      })
      .from(conversations)
      .innerJoin(leads, eq(leads.id, conversations.leadId))
      .leftJoin(users, eq(users.id, conversations.deletedBy))
      .where(isNotNull(conversations.deletedAt))
      .orderBy(
        conversations.leadId,
        conversations.deletedAt,
        sql`${conversations.lastMessageAt} desc nulls last`,
        desc(conversations.id),
      )
      .limit(1000)
    rows.sort((a, b) => (b.c.deletedAt?.getTime() ?? 0) - (a.c.deletedAt?.getTime() ?? 0))
    return {
      items: rows
        .slice(0, 200)
        .flatMap((r) => {
          const c = withLead(r.c)
          return c ? [{ ...r, c }] : []
        })
        .map((r) => ({
          conversationId: r.c.id,
          leadId: r.c.leadId,
          name: r.name,
          phone: r.phone,
          deletedAt: (r.c.deletedAt ?? new Date()).toISOString(),
          deletedByName: r.by,
          lastMessageAt: r.c.lastMessageAt?.toISOString() ?? null,
        })),
    }
  })
}
