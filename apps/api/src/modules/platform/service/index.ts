import {
  type Paginated,
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformAuditEntry,
  type PlatformAuditQuery,
  type PlatformMe,
  type PlatformOverview,
  type PlatformRequestStatus,
  paginated,
} from '@inmobiliaria/contracts'
import { moderationOverview } from '../../moderation/queue'
import * as repo from '../repo'
import { type Deps, iso, type PlatformScope } from './common'

export { decisionActor, type PlatformScope } from './common'
export { approveRequest, getRequest, listRequests, updateRequest } from './requests'
export {
  getTenant,
  listTenants,
  resendTenantInvite,
  setTenantStatus,
  updateTenant,
} from './tenants'

// --- Sesión y resumen -------------------------------------------------------------------------

export function me(scope: PlatformScope): PlatformMe {
  return {
    userId: scope.actor.userId,
    email: scope.actor.email,
    fullName: scope.actor.fullName,
    role: scope.actor.role,
    permissions: [...PLATFORM_ROLE_PERMISSIONS[scope.actor.role]],
  }
}

export async function overview(deps: Deps): Promise<PlatformOverview> {
  return deps.data.withSystem(
    async (tx) => {
      const [byStatus, tenantsCount] = await Promise.all([
        repo.requestStatusCounts(tx),
        repo.tenantStatusCounts(tx),
      ])
      const requests = { new: 0, contacted: 0, approved: 0, rejected: 0 }
      for (const r of byStatus) {
        if (r.status in requests) requests[r.status as PlatformRequestStatus] = Number(r.n)
      }
      return { requests, tenants: tenantsCount, moderation: await moderationOverview(tx) }
    },
    { readOnly: true },
  )
}

// --- Auditoría --------------------------------------------------------------------------------

export async function listAudit(
  deps: Deps,
  q: PlatformAuditQuery,
): Promise<Paginated<PlatformAuditEntry>> {
  const { rows, total } = await deps.data.withSystem((tx) => repo.listPlatformAudit(tx, q), {
    readOnly: true,
  })
  return paginated(
    rows.map((r) => ({
      id: r.id,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      tenant: r.tenantId && r.tenantName ? { id: r.tenantId, name: r.tenantName } : null,
      request:
        r.requestId && r.requestCompany ? { id: r.requestId, companyName: r.requestCompany } : null,
      actor:
        r.actorId && r.actorName
          ? { id: r.actorId, fullName: r.actorName, avatarUrl: r.actorImage ?? null }
          : null,
      diff: (r.diff as Record<string, unknown> | null) ?? null,
      createdAt: iso(r.createdAt),
    })),
    total,
    q,
  )
}
