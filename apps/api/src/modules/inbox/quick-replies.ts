import {
  type Deleted,
  INBOX_MAX_QUICK_REPLIES,
  type QuickReply,
  type QuickReplyInput,
  type QuickReplyPatch,
} from '@inmobiliaria/contracts'
import { asc, count, eq } from 'drizzle-orm'
import { quickReplies } from '../../db/schema'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'

/*
 * Respuestas rápidas de la inmobiliaria (atajo "/" en el compositor, con variables
 * `{cliente}`, `{asesor}`, `{inmobiliaria}` que reemplaza la web al insertar). Las edita el admin
 * en Configuración › Bandeja; las usa quien responde chats. Atajo único por inmobiliaria.
 */

type Row = typeof quickReplies.$inferSelect

const toQuickReply = (r: Row): QuickReply => ({
  id: r.id,
  shortcut: r.shortcut,
  title: r.title,
  body: r.body,
  updatedAt: r.updatedAt.toISOString(),
})

const DUPLICATE = 'Ya existe una respuesta rápida con ese atajo'
const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === '23505'

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.conflict(DUPLICATE)
    throw err
  }
}

export function listQuickReplies(scope: Scope): Promise<{ items: QuickReply[] }> {
  return scope.db.read(async (tx) => {
    const rows = await tx.select().from(quickReplies).orderBy(asc(quickReplies.shortcut))
    return { items: rows.map(toQuickReply) }
  })
}

export function createQuickReply(scope: Scope, input: QuickReplyInput): Promise<QuickReply> {
  return guarded(() =>
    scope.db.run(async (tx) => {
      const [total] = await tx.select({ n: count() }).from(quickReplies)
      if ((total?.n ?? 0) >= INBOX_MAX_QUICK_REPLIES) {
        throw errors.conflict(`Puedes tener hasta ${INBOX_MAX_QUICK_REPLIES} respuestas rápidas`)
      }
      const [row] = await tx
        .insert(quickReplies)
        .values({ ...input, tenantId: scope.auth.tenant.id, createdBy: scope.auth.userId })
        .returning()
      if (!row) throw new Error('Respuesta rápida no creada')
      await audit(tx, scope, {
        action: 'quick_reply.created',
        entity: 'quick_reply',
        entityId: row.id,
        diff: { shortcut: row.shortcut, title: row.title },
      })
      return toQuickReply(row)
    }),
  )
}

export function updateQuickReply(
  scope: Scope,
  id: string,
  patch: QuickReplyPatch,
): Promise<QuickReply> {
  return guarded(() =>
    scope.db.run(async (tx) => {
      const [row] = await tx
        .update(quickReplies)
        .set(patch)
        .where(eq(quickReplies.id, id))
        .returning()
      if (!row) throw errors.notFound('Respuesta rápida')
      await audit(tx, scope, {
        action: 'quick_reply.updated',
        entity: 'quick_reply',
        entityId: id,
        diff: { fields: Object.keys(patch) },
      })
      return toQuickReply(row)
    }),
  )
}

export function deleteQuickReply(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const [row] = await tx.delete(quickReplies).where(eq(quickReplies.id, id)).returning()
    if (!row) throw errors.notFound('Respuesta rápida')
    await audit(tx, scope, {
      action: 'quick_reply.deleted',
      entity: 'quick_reply',
      entityId: id,
      diff: { shortcut: row.shortcut },
    })
    return { id, deleted: true as const }
  })
}
