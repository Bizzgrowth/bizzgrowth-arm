import {
  bogotaDate,
  colombianBusinessDaysBetween,
  type DataRequest,
  type DataRequestChannel,
  type DataRequestKind,
  type DataRequestTopic,
  type LeadDataRequestBadge,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { dataSubjectRequests } from '../../db/schema'

/*
 * piezas sin dependencias del módulo de solicitudes de titulares (las usan el repositorio
 * de leads, el pipeline de mensajes y las rutas sin crear ciclos de importación).
 */

export type DataRequestRow = typeof dataSubjectRequests.$inferSelect

export function toDataRequest(r: DataRequestRow, now: Date = new Date()): DataRequest {
  return {
    id: r.id,
    leadId: r.leadId,
    kind: r.kind as DataRequestKind,
    topic: r.topic as DataRequestTopic,
    channel: r.channel as DataRequestChannel,
    origin: r.origin as DataRequest['origin'],
    status: r.status as DataRequest['status'],
    receivedOn: r.receivedOn,
    dueOn: r.dueOn,
    extendedAt: r.extendedAt?.toISOString() ?? null,
    extensionReason: r.extensionReason,
    notes: r.notes,
    resolution: r.resolution,
    escalationId: r.escalationId,
    createdBy: r.createdBy,
    closedBy: r.closedBy,
    closedAt: r.closedAt?.toISOString() ?? null,
    businessDaysLeft:
      r.status === 'open' ? colombianBusinessDaysBetween(bogotaDate(now), r.dueOn) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

/** Columna calculada del listado de leads: la solicitud abierta que vence primero (o null). */
export const openDataRequestExpr = sql<RawDataRequestBadge | null>`(
  select json_build_object('id', r.id, 'kind', r.kind, 'topic', r.topic,
    'dueOn', to_char(r.due_on, 'YYYY-MM-DD'))
  from ${dataSubjectRequests} r
  where r.lead_id = "leads"."id" and r.status = 'open'
  order by r.due_on, r.created_at
  limit 1)`

export interface RawDataRequestBadge {
  id: string
  kind: string
  topic: string
  dueOn: string
}

export function toDataRequestBadge(r: RawDataRequestBadge | null): LeadDataRequestBadge | null {
  if (!r) return null
  return {
    id: r.id,
    kind: r.kind as DataRequestKind,
    topic: r.topic as DataRequestTopic,
    dueOn: r.dueOn,
  }
}
