import type { AppointmentStatus, FreeSlot, SlotRejectionReason } from '@inmobiliaria/contracts'
import { and, eq, gte, lte, ne, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { appointments, leads, properties } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { publishEvent } from '../../../realtime/hub'
import { alternativesTo, decideSlot, isSlotConflict, loadAgenda } from '../../appointments/agenda'
import { lockAgenda } from '../../appointments/agenda-repo'
import { botPropertyStatus, isAvailableStatus } from '../property-availability'
import {
  type AppointmentDetail,
  type AppointmentRow,
  loadAppointment,
  ownerSlots,
  type Slot,
} from './store'

/*
 * Cita creada por el asistente (B.5). Orden de las reglas:
 *  1. lead e inmueble del tenant (404) y inmueble `active` (409 PROPERTY_NOT_AVAILABLE);
 *  2. deduplicación ±24 h del mismo lead (+inmueble): un reintento devuelve la misma cita;
 *  3. fecha pasada → 400;
 *  4. CUPO (modules/appointments/agenda.ts): propietario ∩ asesor − citas − bloqueos − festivos,
 *     anticipación y horizonte del nodo «Agendamiento», en la zona horaria de la inmobiliaria
 *     (antes: solo si el propietario exigía aprobación y con el desfase del texto recibido);
 *  5. INSERT en un savepoint: si otra solicitud tomó el cupo entre medias, la base responde
 *     23P01 (EXCLUDE de 0326) y se devuelve `slot_taken` con alternativas recalculadas.
 * Duración y margen los impone el nodo (el modelo no los elige).
 */

export interface CreateAppointmentInput {
  leadId: string
  propertyId?: string
  advisorId?: string
  scheduledAt: string
  notes?: string
  /** nombre dado por el cliente en el chat (no pisa uno puesto por el equipo). */
  clientName?: string
}

export type CreateAppointmentResult =
  | { kind: 'created'; detail: AppointmentDetail; pendingApproval: boolean }
  | { kind: 'deduplicated'; appt: AppointmentRow }
  | {
      kind: 'slot_rejected'
      reason: SlotRejectionReason
      alternatives: FreeSlot[]
      requiresApproval: boolean
      /** Franjas semanales del propietario (formato heredado `available_slots`). */
      ownerSlots: Slot[]
    }
  | { kind: 'not_found'; what: 'Lead' | 'Property' }
  | { kind: 'property_unavailable'; status: string }
  | { kind: 'past' }

const DAY = 24 * 3600 * 1000

export async function createAppointment(
  tx: Tx,
  tenantId: string,
  input: CreateAppointmentInput,
  now: Date,
): Promise<CreateAppointmentResult> {
  const [lead] = await tx
    .select({ id: leads.id, name: leads.name, nameSource: leads.nameSource })
    .from(leads)
    .where(and(eq(leads.id, input.leadId), eq(leads.tenantId, tenantId)))
  if (!lead) return { kind: 'not_found', what: 'Lead' }
  if (input.propertyId) {
    const [prop] = await tx
      .select({ id: properties.id, status: botPropertyStatus })
      .from(properties)
      .where(and(eq(properties.id, input.propertyId), eq(properties.tenantId, tenantId)))
    if (!prop) return { kind: 'not_found', what: 'Property' }
    if (!isAvailableStatus(prop.status)) {
      return { kind: 'property_unavailable', status: prop.status }
    }
  }

  const at = new Date(input.scheduledAt)
  const dedupConds = [
    eq(appointments.leadId, input.leadId),
    eq(appointments.tenantId, tenantId),
    ne(appointments.status, 'cancelled'),
    gte(appointments.scheduledAt, new Date(at.getTime() - DAY)),
    lte(appointments.scheduledAt, new Date(at.getTime() + DAY)),
  ]
  if (input.propertyId) dedupConds.push(eq(appointments.propertyId, input.propertyId))
  const [existing] = await tx
    .select()
    .from(appointments)
    .where(and(...dedupConds))
    .limit(1)
  if (existing) return { kind: 'deduplicated', appt: existing }
  if (at.getTime() < now.getTime()) return { kind: 'past' }

  // la elección de asesor y la toma de la franja no se cruzan con otra solicitud del tenant.
  await lockAgenda(tx, tenantId)
  const request = {
    tenantId,
    propertyId: input.propertyId ?? null,
    leadId: input.leadId,
    advisorId: input.advisorId ?? null,
    now,
  }
  const agenda = await loadAgenda(tx, request)
  const rejected = async (reason: SlotRejectionReason, alternatives: FreeSlot[]) => ({
    kind: 'slot_rejected' as const,
    reason,
    alternatives,
    requiresApproval: agenda.requiresApproval,
    ownerSlots: agenda.ownerId ? await ownerSlots(tx, agenda.ownerId) : [],
  })
  const decision = decideSlot(agenda, at)
  if (!decision.ok) return rejected(decision.reason, decision.alternatives)
  let advisorId = decision.advisorId

  const pendingApproval = agenda.requiresApproval
  // con «Confirmar automáticamente» (nodo Agendamiento) nace confirmada: la agenda ya validó
  // el cupo y el propietario no exige aprobación. Si no, queda agendada hasta que el equipo confirme.
  const status: AppointmentStatus = pendingApproval
    ? 'pending_approval'
    : agenda.scheduling.auto_confirm
      ? 'confirmed'
      : 'scheduled'
  const insert = (advisorId: string | null) =>
    tx.transaction(async (sp) => {
      const [row] = await sp
        .insert(appointments)
        .values({
          tenantId,
          leadId: input.leadId,
          propertyId: input.propertyId ?? null,
          assignedTo: advisorId,
          scheduledAt: at,
          durationMinutes: agenda.scheduling.duration_minutes,
          bufferMinutes: agenda.scheduling.buffer_minutes,
          notes: input.notes ?? null,
          status,
          // el plan de recordatorios se calcula desde que se agendó (mismo reloj del turno).
          createdAt: now,
          ...(pendingApproval ? { approvalToken: sql`gen_random_uuid()` } : {}),
        })
        .returning()
      return row
    })
  let created: AppointmentRow | undefined
  // si el asesor lo eligió la agenda y otra solicitud lo tomó entre medias, se recalcula una
  // vez: con varios asesores, la misma hora puede quedar con otro asesor libre.
  for (let attempt = 0; !created; attempt++) {
    try {
      created = await insert(advisorId)
    } catch (err) {
      if (!isSlotConflict(err)) throw err
      const fresh = await loadAgenda(tx, request)
      const again = decideSlot(fresh, at)
      if (attempt > 0 || !again.ok || input.advisorId) {
        return rejected('slot_taken', alternativesTo(fresh, at))
      }
      advisorId = again.advisorId
    }
  }
  if (!created) throw new Error('No se pudo crear la cita')
  // el nombre que dio el cliente se guarda ANTES del aviso (que sale del outbox después del
  // commit). Un nombre escrito por el equipo (`agent`) no se pisa; el del perfil sí se reemplaza.
  const clientName = input.clientName?.trim()
  if (clientName && lead.nameSource !== 'agent' && clientName !== lead.name) {
    await tx
      .update(leads)
      .set({ name: clientName, nameSource: 'client' })
      .where(and(eq(leads.id, input.leadId), eq(leads.tenantId, tenantId)))
  }
  await emitDomainEvent(tx, tenantId, 'appointment.created', {
    appointmentId: created.id,
    requiresApproval: pendingApproval,
    source: 'bot',
  })
  await publishEvent(tx, tenantId, 'appointment.created', {
    id: created.id,
    scheduledAt: created.scheduledAt.toISOString(),
    status,
  })
  const detail = await loadAppointment(tx, created.id)
  if (!detail) throw new Error('Cita recién creada no encontrada')
  return { kind: 'created', detail, pendingApproval }
}
