import type { AuditLogListQuery } from '@inmobiliaria/contracts'
import { and, count, desc, eq, gte, like, lte, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { auditLog, users } from '../../db/schema'
import { escapeLike } from '../properties/repo'

/* Lectura de `audit_log` (RLS: solo admins del tenant la ven). */

function filters(q: AuditLogListQuery): SQL | undefined {
  const conds: SQL[] = []
  if (q.entity) conds.push(eq(auditLog.entity, q.entity))
  if (q.entityId) conds.push(eq(auditLog.entityId, q.entityId))
  if (q.action) {
    conds.push(
      q.action.endsWith('.')
        ? like(auditLog.action, `${escapeLike(q.action)}%`)
        : eq(auditLog.action, q.action),
    )
  }
  if (q.actorUserId) conds.push(eq(auditLog.actorUserId, q.actorUserId))
  if (q.actorType) conds.push(eq(auditLog.actorType, q.actorType))
  if (q.from) conds.push(gte(auditLog.createdAt, new Date(q.from)))
  if (q.to) conds.push(lte(auditLog.createdAt, new Date(q.to)))
  return and(...conds)
}

export async function list(tx: Tx, q: AuditLogListQuery) {
  const where = filters(q)
  const [rows, totals] = await Promise.all([
    tx
      .select({
        a: auditLog,
        actorName: users.fullName,
        actorAvatar: users.avatarUrl,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(where)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    tx.select({ n: count() }).from(auditLog).where(where),
  ])
  return { rows, total: totals[0]?.n ?? 0 }
}
