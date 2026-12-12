import type { Conversation, LeadDetail, LeadListQuery, LeadStatus } from '@inmobiliaria/contracts'
import type { Tx } from '../../../db/client'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { publishEvent } from '../../../realtime/hub'
import { readPublishedAssistantConfig } from '../../assistant/runtime'
import { contactPhotoVisible } from '../../inbox/avatar-url'
import { activeAdvisorExists } from '../../properties/repo'
import { handlersOf } from '../activity-sql'
import { readPreferences, toListItem } from '../mappers'
import * as repo from '../repo'
import { computeLeadScore } from '../score'

// Ayudantes compartidos por las operaciones de leads y conversaciones.

export const NOT_FOUND = 'Lead'
export const CONV_NOT_FOUND = 'Conversación'

export function resolveAssigned(scope: Scope, v: LeadListQuery['assignedTo']): repo.AssignedFilter {
  return v === 'me' ? scope.auth.userId : v
}

/** El asesor asignado debe ser admin/agent ACTIVO del tenant (la FK sola aceptaría otro tenant). */
export async function assertAssignee(tx: Tx, userId: string | null | undefined) {
  if (!userId) return
  if (!(await activeAdvisorExists(tx, userId))) {
    throw errors.validation('Asesor no válido', [
      { path: ['assignedTo'], message: 'Debe ser un administrador o agente activo' },
    ])
  }
}

/** inasistencias para la insignia (nodo Recordatorios publicado; misma lectura que el bot). */
export async function noShowAlertAfter(tx: Tx, tenantId: string): Promise<number> {
  return (await readPublishedAssistantConfig(tx, tenantId)).config.nodes.reminders
    .no_show_alert_after
}

/** Detalle del lead para quien consulta (`scope`: la foto del contacto depende del rol). */
export async function loadDetail(tx: Tx, scope: Scope, id: string): Promise<LeadDetail> {
  const item = await repo.findItem(tx, id)
  if (!item) throw errors.notFound(NOT_FOUND)
  const counts = await repo.counts(tx, id)
  return {
    ...toListItem(item, await noShowAlertAfter(tx, item.tenantId), contactPhotoVisible(scope.auth)),
    computedScore: computeLeadScore({
      status: item.status as LeadStatus,
      name: item.name,
      email: item.email,
      phone: item.phone,
      preferences: readPreferences(item.preferences),
      propertyViews: counts.propertyViews,
      appointments: counts.appointments,
      lastContactAt: item.lastContactAt,
    }),
    counts,
    handlers: await handlersOf(tx, id),
  }
}

export async function publishLead(tx: Tx, scope: Scope, id: string, status: string) {
  await publishEvent(tx, scope.auth.tenant.id, 'lead.updated', {
    id,
    status: status as LeadStatus,
  })
}

export async function publishConversation(tx: Tx, scope: Scope, c: repo.ConversationRow) {
  await publishEvent(tx, scope.auth.tenant.id, 'conversation.updated', {
    id: c.id,
    leadId: c.leadId,
    status: c.status as Conversation['status'],
    botPaused: c.botPaused,
  })
}
