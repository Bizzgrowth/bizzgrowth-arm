import {
  AUTOMATION_TYPES,
  DEFAULT_AUTOMATIONS,
  type Paginated,
  type PartnerRequestApproveInput,
  type PartnerRequestApproveResult,
  type PartnerRequestDetail,
  type PartnerRequestListQuery,
  type PartnerRequestSummary,
  type PartnerRequestUpdateInput,
  type PlatformRequestStatus,
  paginated,
  publicSettingsSchema,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import { RegistrationError, registerTenantWithAdmin } from '../../../db/ops/register-tenant'
import { AppError, errors } from '../../../lib/errors'
import * as repo from '../repo'
import {
  auditPlatform,
  type Deps,
  iso,
  isoOrNull,
  type PlatformScope,
  sendAdminInvitation,
} from './common'
import { getTenant } from './tenants'

// --- Solicitudes ------------------------------------------------------------------------------

function toSummary(r: repo.PartnerRequestRow): PartnerRequestSummary {
  return {
    id: r.id,
    companyName: r.companyName,
    contactName: r.contactName,
    email: r.email,
    phone: r.phone,
    cities: r.cities,
    propertyRange: r.propertyRange,
    status: r.status as PlatformRequestStatus,
    hasNotes: Boolean(r.notes?.trim()),
    createdAt: iso(r.createdAt),
    reviewedAt: isoOrNull(r.reviewedAt),
  }
}

async function toDetail(tx: Tx, r: repo.PartnerRequestRow): Promise<PartnerRequestDetail> {
  const [reviewerName, tenant] = await Promise.all([
    r.reviewedBy ? repo.userName(tx, r.reviewedBy) : Promise.resolve(null),
    r.status === 'approved' ? repo.tenantOfRequest(tx, r.id) : Promise.resolve(null),
  ])
  return {
    ...toSummary(r),
    nit: r.nit,
    contactRole: r.contactRole,
    siteOrSocial: r.siteOrSocial,
    message: r.message,
    consentAt: iso(r.consentAt),
    notes: r.notes,
    reviewedBy: r.reviewedBy && reviewerName ? { id: r.reviewedBy, fullName: reviewerName } : null,
    updatedAt: iso(r.updatedAt),
    tenant,
  }
}

export async function listRequests(
  deps: Deps,
  q: PartnerRequestListQuery,
): Promise<Paginated<PartnerRequestSummary>> {
  const { rows, total } = await deps.data.withSystem((tx) => repo.listRequests(tx, q), {
    readOnly: true,
  })
  return paginated(rows.map(toSummary), total, q)
}

export async function getRequest(deps: Deps, id: string): Promise<PartnerRequestDetail> {
  return deps.data.withSystem(
    async (tx) => {
      const row = await repo.findRequest(tx, id)
      if (!row) throw errors.notFound('Solicitud')
      return toDetail(tx, row)
    },
    { readOnly: true },
  )
}

/** Estado (nueva/contactada/rechazada) y notas internas. `approved` es final. */
export async function updateRequest(
  deps: Deps,
  scope: PlatformScope,
  id: string,
  input: PartnerRequestUpdateInput,
): Promise<PartnerRequestDetail> {
  return deps.data.withSystem(async (tx) => {
    const before = await repo.findRequest(tx, id, { forUpdate: true })
    if (!before) throw errors.notFound('Solicitud')
    const statusChanged = input.status !== undefined && input.status !== before.status
    if (statusChanged && before.status === 'approved') {
      throw errors.invalidState('La solicitud ya fue aprobada y su inmobiliaria creada')
    }
    const notesChanged = input.notes !== undefined && (input.notes ?? null) !== before.notes
    if (!statusChanged && !notesChanged) return toDetail(tx, before)
    const row = await repo.updateRequest(tx, id, {
      ...(statusChanged
        ? { status: input.status, reviewedBy: scope.actor.userId, reviewedAt: new Date() }
        : {}),
      ...(notesChanged ? { notes: input.notes ?? null } : {}),
    })
    if (!row) throw errors.notFound('Solicitud')
    if (statusChanged) {
      await auditPlatform(tx, scope, {
        tenantId: null,
        action: 'partner_request.status_changed',
        entity: 'partner_request',
        entityId: id,
        diff: { from: before.status, to: input.status },
      })
    }
    if (notesChanged) {
      // Sin copiar las notas a la auditoría: solo que cambiaron y su longitud.
      await auditPlatform(tx, scope, {
        tenantId: null,
        action: 'partner_request.notes_updated',
        entity: 'partner_request',
        entityId: id,
        diff: { length: row.notes?.length ?? 0 },
      })
    }
    return toDetail(tx, row)
  })
}

/**
 * "Aprobar y crear inmobiliaria": crea el tenant (nombre, slug, ciudad, publicado o no en el
 * portal) con su administrador SIN contraseña (`registerTenantWithAdmin` en modo invitación,
 * una transacción), marca la solicitud como aprobada y envía la invitación (el administrador
 * crea su propia contraseña; la plataforma nunca la ve).
 */
export async function approveRequest(
  deps: Deps,
  scope: PlatformScope,
  id: string,
  input: PartnerRequestApproveInput,
): Promise<PartnerRequestApproveResult> {
  const request = await deps.data.withSystem((tx) => repo.findRequest(tx, id), { readOnly: true })
  if (!request) throw errors.notFound('Solicitud')
  if (request.status === 'approved') {
    throw errors.invalidState('La solicitud ya fue aprobada y su inmobiliaria creada')
  }
  const settings = tenantSettingsSchema.parse({})
  const publicSettings = publicSettingsSchema.parse({
    city: input.city,
    // contacto público obligatorio (WhatsApp o, si no tiene, teléfono de llamadas).
    ...(input.contactIsWhatsapp
      ? { whatsapp_contact: input.contactNumber }
      : { contact_phone: input.contactNumber }),
  })
  const automations = AUTOMATION_TYPES.map((type) => ({
    type,
    enabled: DEFAULT_AUTOMATIONS[type].enabled,
    config: DEFAULT_AUTOMATIONS[type].config as Record<string, unknown>,
  }))
  let created: { tenantId: string; userId: string }
  try {
    created = await registerTenantWithAdmin(deps.dbs.admin, {
      tenant: {
        name: input.tenantName,
        slug: input.slug,
        settings,
        publicSettings,
        plan: 'esencial',
        portalEnabled: input.portalEnabled,
      },
      admin: {
        email: input.adminEmail,
        fullName: input.adminFullName,
        phone: input.adminPhone ?? null,
        invite: true,
      },
      automations,
      whatsappChannel: { provider: 'evolution', name: 'WhatsApp principal' },
      audit: {
        action: 'tenant.created_by_platform',
        actorUserId: scope.actor.userId,
        actorType: 'platform',
        diff: {
          partnerRequestId: id,
          portalEnabled: input.portalEnabled,
          contactChannel: input.contactIsWhatsapp ? 'whatsapp' : 'phone',
        },
      },
    })
  } catch (err) {
    if (err instanceof RegistrationError) {
      if (err.code === 'slug_taken') {
        throw errors.conflict('Ese identificador (slug) ya está en uso', [
          { path: ['slug'], message: 'Ya existe una inmobiliaria con ese identificador' },
        ])
      }
      if (err.code === 'email_taken') {
        throw new AppError(409, 'USER_ALREADY_EXISTS', 'Ya existe un usuario con ese correo', [
          { path: ['adminEmail'], message: 'Ya existe un usuario con ese correo' },
        ])
      }
      throw errors.validation(err.message)
    }
    throw err
  }
  const detail = await deps.data.withSystem(async (tx) => {
    const row = await repo.updateRequest(tx, id, {
      status: 'approved',
      reviewedBy: scope.actor.userId,
      reviewedAt: new Date(),
    })
    if (!row) throw errors.notFound('Solicitud')
    await auditPlatform(tx, scope, {
      tenantId: created.tenantId,
      action: 'partner_request.approved',
      entity: 'partner_request',
      entityId: id,
      diff: { from: request.status, tenantSlug: input.slug, adminEmail: input.adminEmail },
    })
    return toDetail(tx, row)
  })
  scope.log.info(
    { tenantId: created.tenantId, requestId: id },
    'inmobiliaria creada por plataforma',
  )
  const invitation = await sendAdminInvitation(deps, scope, {
    id: created.userId,
    email: input.adminEmail,
    fullName: input.adminFullName,
    tenantName: input.tenantName,
  })
  return { request: detail, tenant: await getTenant(deps, created.tenantId), invitation }
}
