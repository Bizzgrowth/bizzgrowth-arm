import {
  type Paginated,
  type PlatformInvitation,
  type PlatformTenantDetail,
  type PlatformTenantListQuery,
  type PlatformTenantSummary,
  type PlatformTenantUpdateInput,
  paginated,
  type TenantStatus,
} from '@inmobiliaria/contracts'
import { errors } from '../../../lib/errors'
import { idsWithPassword } from '../../users/repo'
import { numbersUsage } from '../../whatsapp/numbers/shared'
import * as repo from '../repo'
import {
  auditPlatform,
  type Deps,
  iso,
  isoOrNull,
  type PlatformScope,
  sendAdminInvitation,
} from './common'

// --- Inmobiliarias ----------------------------------------------------------------------------

function catalogEnabledOf(publicSettings: unknown): boolean {
  const v = (publicSettings as { catalog_enabled?: unknown } | null)?.catalog_enabled
  return typeof v === 'boolean' ? v : true
}

function cityOf(publicSettings: unknown): string | null {
  const v = (publicSettings as { city?: unknown } | null)?.city
  return typeof v === 'string' && v.trim() ? v : null
}

function toTenantSummary(t: repo.TenantWithCounts): PlatformTenantSummary {
  const status = t.status as TenantStatus
  const tenantCatalogEnabled = catalogEnabledOf(t.publicSettings)
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    city: cityOf(t.publicSettings),
    logoUrl: t.logoUrl,
    status,
    portalEnabled: t.portalEnabled,
    tenantCatalogEnabled,
    visibleInPortal: status === 'active' && t.portalEnabled && tenantCatalogEnabled,
    suspendedAt: isoOrNull(t.suspendedAt),
    createdAt: iso(t.createdAt),
    counts: t.counts,
  }
}

export async function listTenants(
  deps: Deps,
  q: PlatformTenantListQuery,
): Promise<Paginated<PlatformTenantSummary>> {
  const { rows, total } = await deps.data.withSystem((tx) => repo.listTenants(tx, q), {
    readOnly: true,
  })
  return paginated(rows.map(toTenantSummary), total, q)
}

export async function getTenant(deps: Deps, id: string): Promise<PlatformTenantDetail> {
  return deps.data.withSystem(
    async (tx) => {
      const t = await repo.findTenant(tx, id)
      if (!t) throw errors.notFound('Inmobiliaria')
      const admins = await repo.tenantAdmins(tx, id)
      const withPwd = await idsWithPassword(
        tx,
        admins.map((a) => a.id),
      )
      const numbers = await numbersUsage(tx, id)
      return {
        ...toTenantSummary(t),
        suspendedReason: t.suspendedReason,
        whatsappNumbers: numbers,
        admins: admins.map((a) => ({
          id: a.id,
          fullName: a.fullName,
          email: a.email,
          avatarUrl: a.avatarUrl,
          status: !a.isActive ? 'inactive' : withPwd.has(a.id) ? 'active' : 'invited',
        })),
        publicCatalogUrl: `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/p/${t.slug}`,
      }
    },
    { readOnly: true },
  )
}

/**
 * Publicar u ocultar sus inmuebles en el portal: decisión de la plataforma, auditada. (La
 * revisión previa ya no existe: todo se publica al instante.)
 */
export async function updateTenant(
  deps: Deps,
  scope: PlatformScope,
  id: string,
  input: PlatformTenantUpdateInput,
): Promise<PlatformTenantDetail> {
  await deps.data.withSystem(async (tx) => {
    const before = await repo.findTenant(tx, id)
    if (!before) throw errors.notFound('Inmobiliaria')
    if (input.portalEnabled !== undefined && before.portalEnabled !== input.portalEnabled) {
      await repo.updateTenant(tx, id, { portalEnabled: input.portalEnabled })
      await auditPlatform(tx, scope, {
        tenantId: id,
        action: input.portalEnabled ? 'tenant.portal_enabled' : 'tenant.portal_disabled',
        entity: 'tenant',
        entityId: id,
        diff: { from: before.portalEnabled, to: input.portalEnabled },
      })
    }
    // límite de números de WhatsApp vigentes (no puede quedar por debajo de los que usa:
    // se archivan antes desde el panel de la inmobiliaria; nunca se borran datos por esto).
    const limit = input.whatsappNumbersLimit
    if (limit !== undefined && before.whatsappNumbersLimit !== limit) {
      const { used } = await numbersUsage(tx, id)
      if (limit < used) {
        throw errors.invalidState(
          `La inmobiliaria ya usa ${used} números de WhatsApp: el límite no puede ser menor`,
        )
      }
      await repo.updateTenant(tx, id, { whatsappNumbersLimit: limit })
      await auditPlatform(tx, scope, {
        tenantId: id,
        action: 'tenant.whatsapp_numbers_limit_changed',
        entity: 'tenant',
        entityId: id,
        diff: { from: before.whatsappNumbersLimit, to: limit },
      })
    }
  })
  return getTenant(deps, id)
}

export async function setTenantStatus(
  deps: Deps,
  scope: PlatformScope,
  id: string,
  next: TenantStatus,
  reason?: string,
): Promise<PlatformTenantDetail> {
  await deps.data.withSystem(async (tx) => {
    const before = await repo.findTenant(tx, id)
    if (!before) throw errors.notFound('Inmobiliaria')
    if (before.status === next) return
    await repo.updateTenant(
      tx,
      id,
      next === 'suspended'
        ? { status: 'suspended', suspendedAt: new Date(), suspendedReason: reason ?? null }
        : { status: 'active', suspendedAt: null, suspendedReason: null },
    )
    await auditPlatform(tx, scope, {
      tenantId: id,
      action: next === 'suspended' ? 'tenant.suspended' : 'tenant.reactivated',
      entity: 'tenant',
      entityId: id,
      diff: next === 'suspended' ? { reason } : { previousReason: before.suspendedReason },
    })
  })
  return getTenant(deps, id)
}

/** Reenvía la invitación al primer administrador que aún no creó su contraseña. */
export async function resendTenantInvite(
  deps: Deps,
  scope: PlatformScope,
  id: string,
): Promise<PlatformInvitation> {
  const tenant = await getTenant(deps, id)
  const pending = tenant.admins.find((a) => a.status === 'invited')
  if (!pending) throw errors.invalidState('Sus administradores ya activaron su cuenta')
  await deps.data.withSystem((tx) =>
    auditPlatform(tx, scope, {
      tenantId: id,
      action: 'tenant.invite_resent',
      entity: 'user',
      entityId: pending.id,
      diff: { email: pending.email },
    }),
  )
  return sendAdminInvitation(deps, scope, {
    id: pending.id,
    email: pending.email,
    fullName: pending.fullName,
    tenantName: tenant.name,
  })
}
