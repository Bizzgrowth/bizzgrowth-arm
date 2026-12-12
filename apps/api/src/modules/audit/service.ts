import {
  AUDIT_ACTOR_TYPES,
  type AuditLogEntry,
  type AuditLogListQuery,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import type { Scope } from '../../lib/scope'
import { isRecord } from '../settings/mappers'
import * as repo from './repo'

/* Bitácora de auditoría (`/v1/audit-log`, solo admin). Solo lectura. */

type ActorType = (typeof AUDIT_ACTOR_TYPES)[number]

export async function listAuditLog(
  scope: Scope,
  q: AuditLogListQuery,
): Promise<Paginated<AuditLogEntry>> {
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q))
  return paginated(
    rows.map(({ a, actorName, actorAvatar }) => ({
      id: a.id,
      action: a.action,
      entity: a.entity,
      entityId: a.entityId,
      actorType: (AUDIT_ACTOR_TYPES as readonly string[]).includes(a.actorType)
        ? (a.actorType as ActorType)
        : 'system',
      actor: a.actorUserId
        ? { id: a.actorUserId, fullName: actorName ?? '', avatarUrl: actorAvatar ?? null }
        : null,
      diff: isRecord(a.diff) ? a.diff : null,
      ip: a.ip,
      createdAt: a.createdAt.toISOString(),
    })),
    total,
    q,
  )
}
