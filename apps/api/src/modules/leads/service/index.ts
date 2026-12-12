import {
  checkPlanLimit,
  type Deleted,
  LEAD_STATUSES,
  type LeadBoard,
  type LeadBoardQuery,
  type LeadCreateInput,
  type LeadDetail,
  type LeadListItem,
  type LeadListQuery,
  type LeadPropertyView,
  type LeadPropertyViewInput,
  type LeadSource,
  type LeadStatus,
  type LeadUpdateInput,
  type Paginated,
  paginated,
} from '@inmobiliaria/contracts'
import { audit, shallowDiff } from '../../../lib/audit'
import { emitDomainEvent } from '../../../lib/domain-events'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { publishEvent } from '../../../realtime/hub'
import { afterLeadCreated, lockMonthLeadUsage } from '../../billing/lead-quota'
import { recordConsent } from '../../consents/record'
import { queueAvatarPurge } from '../../inbox/avatar-cleanup'
import { contactPhotoVisible } from '../../inbox/avatar-url'
import { promoteContact } from '../contact'
import { toLead, toListItem, toPropertyView } from '../mappers'
import { actorOfScope } from '../merge-actor'
import * as repo from '../repo'
import { autoQualify } from '../score'
import { linkHiddenWhatsappNumber } from '../whatsapp-identity'
import {
  assertAssignee,
  loadDetail,
  NOT_FOUND,
  noShowAlertAfter,
  publishLead,
  resolveAssigned,
} from './helpers'

export {
  getConversation,
  listLeadConversations,
  listMessages,
  pauseConversationBot,
  pauseLeadBot,
  resumeConversationBot,
  resumeLeadBot,
  updateConversation,
} from './conversations'

/*
 * Leads (`/v1/leads`) y conversaciones (`/v1/conversations`).
 * Lectura: cualquier rol. Escritura: `leads:write` (admin/agent). Borrar un lead: admin.
 * Cada mutación: auditoría + evento SSE en la misma transacción. Pausar/reanudar el bot emite
 * además los eventos de dominio `lead.bot_paused` / `lead.bot_unpaused` (outbox) por
 * conversación afectada, en la MISMA transacción.
 */

// --- Consultas -------------------------------------------------------------------------

export async function listLeads(scope: Scope, q: LeadListQuery): Promise<Paginated<LeadListItem>> {
  const { rows, total, alertAfter } = await scope.db.read(async (tx) => ({
    ...(await repo.list(tx, { ...q, assignedTo: resolveAssigned(scope, q.assignedTo) }, q)),
    alertAfter: await noShowAlertAfter(tx, scope.auth.tenant.id),
  }))
  const photo = contactPhotoVisible(scope.auth)
  return paginated(
    rows.map((r) => toListItem(r, alertAfter, photo)),
    total,
    q,
  )
}

/**
 * Kanban: una columna por estado (total + las `perColumn` más recientes) y los urgentes.
 * `extra` = filtros internos (sin contrato HTTP) del copiloto: clientes nuevos de un periodo
 * (`createdFrom`/`createdTo`) y solo los que cuentan en las métricas (`counted`).
 */
export async function getBoard(
  scope: Scope,
  q: LeadBoardQuery,
  extra: Pick<repo.LeadFilters, 'createdFrom' | 'createdTo' | 'counted'> = {},
): Promise<LeadBoard> {
  const f: repo.LeadFilters = {
    ...extra,
    assignedTo: resolveAssigned(scope, q.assignedTo),
    search: q.search,
    source: q.source,
    channel: q.channel,
    status: q.status,
    verification: q.verification,
    closeSuggestion: q.closeSuggestion,
    handledBy: q.handledBy,
  }
  const { totals, items, urgent, alertAfter } = await scope.db.read(async (tx) => ({
    totals: await repo.countByStatus(tx, f),
    items: await repo.boardItems(tx, f, q.perColumn),
    urgent: await repo.urgentItems(tx, f, q.perColumn),
    alertAfter: await noShowAlertAfter(tx, scope.auth.tenant.id),
  }))
  const photo = contactPhotoVisible(scope.auth)
  const item = (r: repo.LeadItemRow) => toListItem(r, alertAfter, photo)
  return {
    columns: LEAD_STATUSES.map((status) => ({
      status,
      total: totals.get(status) ?? 0,
      items: items.filter((i) => i.status === status).map(item),
    })),
    urgent: urgent.map(item),
  }
}

export async function getLead(scope: Scope, id: string): Promise<LeadDetail> {
  return scope.db.read((tx) => loadDetail(tx, scope, id))
}

// --- Altas y cambios -------------------------------------------------------------------

export async function createLead(
  scope: Scope,
  input: LeadCreateInput,
  opts: { planLimits: boolean } = { planLimits: false },
): Promise<LeadDetail> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    // Altas manuales (panel o API key): SÍ bloquean con 402 al llegar al límite del mes. Las
    // del bot no (`messaging/store.upsertLeadByPhone`).
    const usage = await lockMonthLeadUsage(tx, tenantId, opts.planLimits)
    const current = usage.current
    const check = checkPlanLimit(scope.auth.tenant.plan, 'leadsPerMonth', current)
    if (opts.planLimits && !check.allowed) {
      throw errors.planLimit(check.message ?? 'Límite de leads del mes alcanzado', {
        resource: 'leadsPerMonth',
        current,
        limit: check.limit ?? current,
      })
    }
    await assertAssignee(tx, input.assignedTo)
    const status =
      input.status !== 'new' ? input.status : (autoQualify('new', input.score, undefined) ?? 'new')
    // el número ya era un CONTACTO (el equipo le escribió y no ha respondido): registrarlo
    // a mano lo convierte en lead con lo que se escribió (sin duplicar ni perder su chat).
    const contact = await repo.findWhatsappContact(tx, input.phone)
    if (contact) {
      await repo.update(tx, contact.id, {
        ...(input.name ? { name: input.name, nameSource: 'agent' as const } : {}),
        ...(input.email ? { email: input.email } : {}),
        status,
        score: input.score,
        ...(input.assignedTo ? { assignedTo: input.assignedTo } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
        tags: [...new Set([...contact.tags, ...input.tags])],
        preferences: input.preferences,
      })
      await promoteContact(tx, tenantId, contact, {
        planLimits: opts.planLimits,
        via: 'manual',
        scope,
      })
      await recordConsent(tx, {
        tenantId,
        subjectType: 'lead',
        subjectId: contact.id,
        purpose: 'manual_entry',
        channel: scope.auth.apiKey ? 'api' : 'panel',
        declaredBy: scope.auth.userId,
        apiKeyId: scope.auth.apiKey?.id ?? null,
      })
      return loadDetail(tx, scope, contact.id)
    }
    const row = await repo.insert(tx, {
      tenantId,
      phone: input.phone,
      name: input.name ?? null,
      // escrito por el equipo (panel o API key).
      nameSource: input.name ? 'agent' : null,
      email: input.email ?? null,
      status,
      score: input.score,
      source: input.source,
      assignedTo: input.assignedTo ?? null,
      notes: input.notes ?? null,
      tags: [...new Set(input.tags)],
      preferences: input.preferences,
    })
    await audit(tx, scope, {
      action: 'lead.created',
      entity: 'lead',
      entityId: row.id,
      diff: { phone: row.phone, name: row.name, status: row.status, source: row.source },
    })
    // quien lo registra declaró tener la autorización del titular (contrato: obligatoria).
    // Sin IP: la del panel es de quien declara, no del titular (lo identifica `declared_by`).
    await recordConsent(tx, {
      tenantId,
      subjectType: 'lead',
      subjectId: row.id,
      purpose: 'manual_entry',
      channel: scope.auth.apiKey ? 'api' : 'panel',
      declaredBy: scope.auth.userId,
      apiKeyId: scope.auth.apiKey?.id ?? null,
    })
    await publishEvent(tx, tenantId, 'lead.created', {
      id: row.id,
      phone: row.phone,
      name: row.name,
    })
    await afterLeadCreated(tx, tenantId, usage, {
      id: row.id,
      source: row.source as LeadSource,
      overPlan: false,
    })
    return loadDetail(tx, scope, row.id)
  })
}

export async function updateLead(
  scope: Scope,
  id: string,
  input: LeadUpdateInput,
): Promise<LeadDetail> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id, true)
    if (!before) throw errors.notFound(NOT_FOUND)
    await assertAssignee(tx, input.assignedTo)
    const values: Partial<repo.LeadInsert> = {}
    // el asesor escribe el número de un cliente de WhatsApp que lo tenía oculto. Si ya era
    // de otro lead (p. ej. del portal), ese otro se une a ESTE sin pérdida (`lead.merged`).
    if (input.phone && before.channel === 'whatsapp' && !before.phone) {
      await linkHiddenWhatsappNumber(tx, actorOfScope(scope), id, input.phone)
    } else if (input.phone !== undefined) values.phone = input.phone
    if (input.name !== undefined) {
      values.name = input.name
      values.nameSource = input.name ? 'agent' : null
    }
    if (input.email !== undefined) values.email = input.email
    if (input.score !== undefined) values.score = input.score
    if (input.source !== undefined) values.source = input.source
    if (input.assignedTo !== undefined) values.assignedTo = input.assignedTo
    if (input.notes !== undefined) values.notes = input.notes
    if (input.tags !== undefined) values.tags = [...new Set(input.tags)]
    if (input.preferences !== undefined) values.preferences = input.preferences
    const status = autoQualify(before.status as LeadStatus, input.score, input.status)
    if (status !== undefined) values.status = status
    const after = Object.keys(values).length
      ? await repo.update(tx, id, values)
      : await repo.findById(tx, id)
    if (!after) throw errors.notFound(NOT_FOUND)
    if (after.status !== before.status) {
      await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.status_changed', {
        leadId: id,
        from: before.status as LeadStatus,
        to: after.status as LeadStatus,
      })
    }
    const keys = [...Object.keys(input), ...(status !== undefined ? ['status'] : [])]
    await audit(tx, scope, {
      action: 'lead.updated',
      entity: 'lead',
      entityId: id,
      diff: shallowDiff(toLead(before), toLead(after), [...new Set(keys)]),
    })
    await publishLead(tx, scope, id, after.status)
    return loadDetail(tx, scope, id)
  })
}

/** Mover en el kanban: solo cambia el estado (sin efectos externos). */
export async function moveLeadStatus(
  scope: Scope,
  id: string,
  status: LeadStatus,
): Promise<LeadDetail> {
  return scope.db.run(async (tx) => {
    const before = await repo.findById(tx, id, true)
    if (!before) throw errors.notFound(NOT_FOUND)
    if (before.status !== status) {
      await repo.update(tx, id, { status })
      await emitDomainEvent(tx, scope.auth.tenant.id, 'lead.status_changed', {
        leadId: id,
        from: before.status as LeadStatus,
        to: status,
      })
      await audit(tx, scope, {
        action: 'lead.status_changed',
        entity: 'lead',
        entityId: id,
        diff: { status: { from: before.status, to: status } },
      })
      await publishLead(tx, scope, id, status)
    }
    return loadDetail(tx, scope, id)
  })
}

export async function deleteLead(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    // los archivos de su foto de perfil se borran por outbox (si la transacción confirma).
    await queueAvatarPurge(tx, scope.auth.tenant.id, [id])
    const row = await repo.remove(tx, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'lead.deleted',
      entity: 'lead',
      entityId: id,
      diff: { phone: row.phone, name: row.name, status: row.status },
    })
    await publishLead(tx, scope, id, row.status)
    return { id, deleted: true as const }
  })
}

// --- Vistas de propiedades -------------------------------------------------------------

export async function listPropertyViews(
  scope: Scope,
  leadId: string,
): Promise<{ items: LeadPropertyView[] }> {
  return scope.db.read(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    const rows = await repo.propertyViews(tx, leadId)
    return { items: rows.map(toPropertyView) }
  })
}

/** Marca (o actualiza) que el lead vio una propiedad del tenant. */
export async function upsertPropertyView(
  scope: Scope,
  leadId: string,
  input: LeadPropertyViewInput,
): Promise<LeadPropertyView> {
  const tenantId = scope.auth.tenant.id
  return scope.db.run(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    if (!(await repo.propertyExists(tx, input.propertyId))) {
      throw errors.validation('Propiedad no encontrada', [
        { path: ['propertyId'], message: 'Propiedad no encontrada' },
      ])
    }
    await repo.upsertPropertyView(tx, {
      tenantId,
      leadId,
      propertyId: input.propertyId,
      source: input.source,
      notes: input.notes,
    })
    const row = await repo.propertyView(tx, leadId, input.propertyId)
    if (!row) throw errors.notFound('Vista')
    await audit(tx, scope, {
      action: 'lead.property_viewed',
      entity: 'lead',
      entityId: leadId,
      diff: { propertyId: input.propertyId, source: input.source },
    })
    return toPropertyView(row)
  })
}

export async function deletePropertyView(
  scope: Scope,
  leadId: string,
  propertyId: string,
): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    if (!(await repo.findById(tx, leadId))) throw errors.notFound(NOT_FOUND)
    const row = await repo.deletePropertyView(tx, leadId, propertyId)
    if (!row) throw errors.notFound('Vista')
    await audit(tx, scope, {
      action: 'lead.property_view_deleted',
      entity: 'lead',
      entityId: leadId,
      diff: { propertyId },
    })
    return { id: propertyId, deleted: true as const }
  })
}
