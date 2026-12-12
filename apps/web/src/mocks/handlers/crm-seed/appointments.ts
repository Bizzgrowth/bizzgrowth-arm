import { bogotaAt, DAY, HOUR, iso, mockId, now, TENANT_ID } from './core'
import { leads } from './leads'
import { properties } from './properties'
import { team } from './team'

// ---------------------------------------------------------------------------
// Citas
// ---------------------------------------------------------------------------

export interface AppointmentRow {
  id: string
  tenantId: string
  leadId: string
  propertyId: string | null
  scheduledAt: string
  durationMinutes: number
  status:
    | 'scheduled'
    | 'confirmed'
    | 'completed'
    | 'cancelled'
    | 'no_show'
    | 'pending_approval'
    | 'escalated'
  assignedTo: string | null
  notes: string | null
  reminder24hSent: boolean
  reminder1hSent: boolean
  ownerNotifiedAt: string | null
  createdAt: string
  updatedAt: string
}

const appt = (
  leadIdx: number,
  propIdx: number | null,
  scheduledAt: string,
  status: AppointmentRow['status'],
  advisorIdx: number | null,
  notes: string | null = null,
): AppointmentRow => {
  const past = Date.parse(scheduledAt) < now
  return {
    id: mockId(),
    tenantId: TENANT_ID,
    leadId: leads[leadIdx]?.id ?? '',
    propertyId: propIdx === null ? null : (properties[propIdx]?.id ?? null),
    scheduledAt,
    durationMinutes: 60,
    status,
    assignedTo: advisorIdx === null ? null : (team[advisorIdx]?.id ?? null),
    notes,
    reminder24hSent: past,
    reminder1hSent: past,
    ownerNotifiedAt: status === 'pending_approval' ? iso(-5 * HOUR) : null,
    createdAt: iso(-12 * DAY),
    updatedAt: iso(-DAY),
  }
}

export const appointments: AppointmentRow[] = [
  appt(7, 2, bogotaAt(0, 16), 'confirmed', 3, 'Llega con su pareja. Preguntar por mascotas.'),
  appt(3, 1, bogotaAt(1, 10), 'pending_approval', 3),
  appt(9, 0, bogotaAt(1, 15, 30), 'scheduled', 1),
  appt(4, 4, bogotaAt(2, 11), 'scheduled', 1),
  appt(5, 3, bogotaAt(3, 9), 'confirmed', 4),
  appt(6, 5, bogotaAt(4, 14), 'scheduled', 0),
  appt(8, 7, bogotaAt(6, 10), 'pending_approval', 4),
  appt(15, 9, bogotaAt(8, 17), 'scheduled', 3),
  appt(10, 12, bogotaAt(10, 9, 30), 'scheduled', 3),
  appt(1, 0, bogotaAt(13, 11), 'scheduled', 1),
  appt(0, 2, bogotaAt(-1, 10), 'completed', 1, 'Le gustó mucho; pidió el contrato de arriendo.'),
  appt(11, 8, bogotaAt(-3, 15), 'completed', 4),
  appt(13, 6, bogotaAt(-4, 11), 'no_show', 3),
  appt(12, 10, bogotaAt(-6, 16), 'completed', 1),
  appt(9, 13, bogotaAt(-8, 10), 'cancelled', 1, 'Cancelada: el cliente viajó.'),
  appt(5, 3, bogotaAt(-10, 9), 'completed', 4),
  appt(2, 11, bogotaAt(-2, 18), 'escalated', null),
  // Cliente sin celular (número oculto de WhatsApp), visita sin confirmar.
  appt(16, 4, bogotaAt(2, 9), 'scheduled', 3),
]
