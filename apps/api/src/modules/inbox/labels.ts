import {
  type ConversationLabelsInput,
  type Deleted,
  INBOX_MAX_LABELS,
  type InboxItem,
  type InboxLabel,
  type InboxLabelColor,
  type InboxLabelInput,
  type InboxLabelPatch,
} from '@inmobiliaria/contracts'
import { and, asc, count, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import { conversationLabels, conversations, inboxLabels } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { itemIn, publishTaken } from './service'

/*
 * Etiquetas de chat con color (como WhatsApp Business): el admin las crea, edita y borra
 * (Configuración › Bandeja); quien responde chats las pone y las quita; todos las ven y filtran.
 * Nombre único por inmobiliaria (sin distinguir mayúsculas).
 */

type Row = typeof inboxLabels.$inferSelect

const toLabel = (r: Row, n: number): InboxLabel => ({
  id: r.id,
  name: r.name,
  color: r.color as InboxLabelColor,
  count: n,
})

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === '23505'

const DUPLICATE = 'Ya existe una etiqueta con ese nombre'

export function listLabels(scope: Scope): Promise<{ items: InboxLabel[] }> {
  return scope.db.read(async (tx) => {
    const rows = await tx
      .select({
        l: inboxLabels,
        // Columna calificada a mano: con una sola tabla Drizzle no la califica y dentro de la
        // subconsulta `"id"` se resolvería contra `c`.
        n: sql<number>`(select count(*)::int from ${conversationLabels} cl
          join ${conversations} c on c.id = cl.conversation_id
          where cl.label_id = inbox_labels.id and c.deleted_at is null and c.status <> 'closed')`,
      })
      .from(inboxLabels)
      .orderBy(asc(sql`lower(${inboxLabels.name})`))
    return { items: rows.map((r) => toLabel(r.l, r.n ?? 0)) }
  })
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.conflict(DUPLICATE)
    throw err
  }
}

export function createLabel(scope: Scope, input: InboxLabelInput): Promise<InboxLabel> {
  return guarded(() =>
    scope.db.run(async (tx) => {
      const [total] = await tx.select({ n: count() }).from(inboxLabels)
      if ((total?.n ?? 0) >= INBOX_MAX_LABELS) {
        throw errors.conflict(`Puedes tener hasta ${INBOX_MAX_LABELS} etiquetas`)
      }
      const [row] = await tx
        .insert(inboxLabels)
        .values({ tenantId: scope.auth.tenant.id, name: input.name, color: input.color })
        .returning()
      if (!row) throw new Error('Etiqueta no creada')
      await audit(tx, scope, {
        action: 'inbox_label.created',
        entity: 'inbox_label',
        entityId: row.id,
        diff: { name: row.name, color: row.color },
      })
      return toLabel(row, 0)
    }),
  )
}

export function updateLabel(scope: Scope, id: string, patch: InboxLabelPatch): Promise<InboxLabel> {
  return guarded(() =>
    scope.db.run(async (tx) => {
      const [row] = await tx
        .update(inboxLabels)
        .set(patch)
        .where(eq(inboxLabels.id, id))
        .returning()
      if (!row) throw errors.notFound('Etiqueta')
      await audit(tx, scope, {
        action: 'inbox_label.updated',
        entity: 'inbox_label',
        entityId: id,
        diff: patch,
      })
      const [n] = await tx
        .select({ n: count() })
        .from(conversationLabels)
        .where(eq(conversationLabels.labelId, id))
      return toLabel(row, n?.n ?? 0)
    }),
  )
}

export function deleteLabel(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const [row] = await tx.delete(inboxLabels).where(eq(inboxLabels.id, id)).returning()
    if (!row) throw errors.notFound('Etiqueta')
    await audit(tx, scope, {
      action: 'inbox_label.deleted',
      entity: 'inbox_label',
      entityId: id,
      diff: { name: row.name },
    })
    return { id, deleted: true as const }
  })
}

/** Reemplaza las etiquetas de un chat (las que no son de la inmobiliaria → 404 genérico). */
export function setConversationLabels(
  scope: Scope,
  id: string,
  input: ConversationLabelsInput,
  now: Date,
): Promise<InboxItem> {
  const wanted = [...new Set(input.labelIds)]
  return scope.db.run(async (tx) => {
    await itemIn(tx, scope, id, now)
    if (wanted.length) {
      const found = await tx
        .select({ id: inboxLabels.id })
        .from(inboxLabels)
        .where(inArray(inboxLabels.id, wanted))
      if (found.length !== wanted.length) throw errors.notFound('Etiqueta')
    }
    await tx
      .delete(conversationLabels)
      .where(
        and(
          eq(conversationLabels.conversationId, id),
          wanted.length ? notInArray(conversationLabels.labelId, wanted) : undefined,
        ),
      )
    if (wanted.length) {
      await tx
        .insert(conversationLabels)
        .values(
          wanted.map((labelId) => ({
            conversationId: id,
            labelId,
            tenantId: scope.auth.tenant.id,
          })),
        )
        .onConflictDoNothing()
    }
    await audit(tx, scope, {
      action: 'conversation.labeled',
      entity: 'conversation',
      entityId: id,
      diff: { labelIds: wanted },
    })
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), isNull(conversations.deletedAt)))
    if (conv) await publishTaken(tx, scope, conv)
    return itemIn(tx, scope, id, now)
  })
}
