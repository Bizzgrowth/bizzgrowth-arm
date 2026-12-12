import {
  type AppointmentChange,
  type AppointmentChangeKind,
  type AppointmentChangeSource,
  type AppointmentItem,
  type AppointmentStatus,
  needsPropertyUnavailableNotice,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import { iso } from '../properties/mappers'
import type { AppointmentItemRow } from './repo'

/** último cambio anotado con quién, para «Agendada por …» en el lead. */
function lastChangeOf(r: AppointmentItemRow): AppointmentChange | null {
  if (!r.lastChangeAt || !r.lastChangeKind) return null
  const source = (r.lastChangeSource ?? 'system') as AppointmentChangeSource
  return {
    kind: r.lastChangeKind as AppointmentChangeKind,
    source,
    // El nombre solo cuando lo hizo una persona (o quien creó la API key), como en `unseen`.
    actor:
      (source === 'staff' || source === 'api') && r.lastChangeUserId
        ? { id: r.lastChangeUserId, fullName: r.lastChangeUserName ?? '' }
        : null,
    at: r.lastChangeAt.toISOString(),
  }
}

/**
 * Fila → contrato. `approvalToken` NUNCA sale de la API. `propertyUnavailable` se calcula
 * al leer: cita futura y abierta con la propiedad fuera de `active`.
 */
export function toItem(r: AppointmentItemRow, now: Date = new Date()): AppointmentItem {
  const property = r.property
    ? { ...r.property, status: r.property.status as PropertyStatus }
    : null
  return {
    id: r.id,
    tenantId: r.tenantId,
    leadId: r.leadId,
    propertyId: r.propertyId,
    scheduledAt: r.scheduledAt.toISOString(),
    durationMinutes: r.durationMinutes,
    status: r.status as AppointmentStatus,
    assignedTo: r.assignedTo,
    notes: r.notes,
    reminder24hSent: r.reminder24hSent,
    reminder1hSent: r.reminder1hSent,
    ownerNotifiedAt: iso(r.ownerNotifiedAt),
    clientConfirmation: r.clientConfirmation as AppointmentItem['clientConfirmation'],
    rescheduledCount: r.rescheduledCount,
    cancelledBy: r.cancelledBy as AppointmentItem['cancelledBy'],
    cancelledLate: r.cancelledLate,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    lead: r.lead,
    property,
    assignedUser: r.assignedUser,
    propertyUnavailable: needsPropertyUnavailableNotice({ ...r, property }, now),
    lastChange: lastChangeOf(r),
  }
}
