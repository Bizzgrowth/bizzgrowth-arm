import { randomUUID } from 'node:crypto'
import type { AppointmentStatus, FreeSlot, SlotRejectionReason } from '@inmobiliaria/contracts'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { appointments } from '../../db/schema'
import { emitDomainEvent } from '../../lib/domain-events'

import { publishEvent } from '../../realtime/hub'
import { alternativesTo, decideSlot, isSlotConflict, loadAgenda } from './agenda'
import { lockAgenda } from './agenda-repo'
import { slotLabel } from './slot-time'

/*
 * REPROGRAMAR una cita (ASISTENTE-CONFIGURABLE.md §7.3). La misma función para la
 * herramienta `reprogramar_cita` del asistente (`source: 'client'`) y para el panel
 * (`source: 'staff'`):
 *  - un UPDATE de la MISMA fila en un savepoint: la restricción EXCLUDE valida el cupo (otra
 *    solicitud simultánea → `slot_taken` con alternativas), y antes se valida contra la agenda
 *    (propietario ∩ asesor − citas − bloqueos − festivos), sin contar el cupo de la propia cita;
 *  - reinicia recordatorios, confirmación SÍ/NO y la pregunta de no-show; `rescheduled_count+1`;
 *  - si el propietario exige aprobación, vuelve a `pending_approval` (token nuevo) y se le pide
 *    de nuevo (evento `appointment.created`); el asesor recibe aviso interno
 *    (`appointment.rescheduled`) y, si la movió el equipo, también el cliente;
 *  - la CONFIRMACIÓN era para la hora anterior (`nextStatus`): desde el chat una `confirmed`
 *    vuelve a `scheduled` (el asesor debe confirmar de nuevo; nota «la confirmación anterior era
 *    para …»), salvo con «Confirmar automáticamente» en Agendamiento, que la re-confirma sola
 *    bajo la misma regla (agenda validada y propietario sin aprobación). Si la mueve el EQUIPO
 *    (quien confirma), la confirmación se mantiene;
 *  - desde el chat: solo si el nodo lo permite (`allow_reschedule`) y como máximo
 *    `max_reschedules` veces; pasado el tope el llamador escala a un asesor. Con menos de 24 h
 *    no cuenta como cancelación tardía, pero queda anotado [S, pregunta 9].
 * El contexto `tx` es el del llamador (RLS del tenant).
 */

export type RescheduleSource = 'client' | 'staff'

export interface RescheduleInput {
  tenantId: string
  appointmentId: string
  scheduledAt: Date
  now: Date
  source: RescheduleSource
  reason?: string | null
}

export type RescheduleResult =
  | {
      kind: 'rescheduled'
      row: typeof appointments.$inferSelect
      previousScheduledAt: Date
      pendingApproval: boolean
      maxReschedules: number
    }
  | { kind: 'slot_rejected'; reason: SlotRejectionReason; alternatives: FreeSlot[] }
  | { kind: 'limit'; maxReschedules: number; row: typeof appointments.$inferSelect }
  | { kind: 'disabled' }
  | { kind: 'not_found' }
  | { kind: 'invalid_state'; status: string }

/** Estados que se pueden reprogramar (el panel también reprograma una escalada). */
const MOVABLE: Record<RescheduleSource, readonly AppointmentStatus[]> = {
  client: ['scheduled', 'confirmed', 'pending_approval'],
  staff: ['scheduled', 'confirmed', 'pending_approval', 'escalated'],
}

const LATE_HOURS = 24

type StatusChange = Partial<
  Pick<typeof appointments.$inferInsert, 'status' | 'approvalToken' | 'ownerNotifiedAt'>
>

/** Estado tras reprogramar (ver cabecera). */
export function nextStatus(
  current: string,
  source: RescheduleSource,
  pendingApproval: boolean,
  autoConfirm: boolean,
): StatusChange {
  if (pendingApproval) {
    return { status: 'pending_approval', approvalToken: randomUUID(), ownerNotifiedAt: null }
  }
  const leavesApproval = current === 'pending_approval' ? { approvalToken: null } : {}
  if (source === 'client') {
    const status = autoConfirm ? 'confirmed' : 'scheduled'
    return status === current ? {} : { status, ...leavesApproval }
  }
  return current === 'pending_approval' ? { status: 'scheduled', approvalToken: null } : {}
}

export async function rescheduleAppointment(
  tx: Tx,
  input: RescheduleInput,
): Promise<RescheduleResult> {
  const [appt] = await tx
    .select()
    .from(appointments)
    .where(eq(appointments.id, input.appointmentId))
    .for('update')
  if (!appt || appt.tenantId !== input.tenantId) return { kind: 'not_found' }
  if (!(MOVABLE[input.source] as readonly string[]).includes(appt.status)) {
    return { kind: 'invalid_state', status: appt.status }
  }
  await lockAgenda(tx, input.tenantId)
  const request = {
    tenantId: input.tenantId,
    propertyId: appt.propertyId,
    leadId: appt.leadId,
    // El equipo mantiene el asesor que eligió; desde el chat se prefiere el mismo si está libre.
    advisorId: input.source === 'staff' ? appt.assignedTo : null,
    preferredAdvisorId: appt.assignedTo,
    excludeAppointmentId: appt.id,
    durationMinutes: appt.durationMinutes,
    now: input.now,
  }
  const agenda = await loadAgenda(tx, request)
  const node = agenda.scheduling
  if (input.source === 'client') {
    if (!node.enabled || !node.allow_reschedule) return { kind: 'disabled' }
    if (appt.rescheduledCount >= node.max_reschedules) {
      return { kind: 'limit', maxReschedules: node.max_reschedules, row: appt }
    }
  }
  const decision = decideSlot(agenda, input.scheduledAt)
  if (!decision.ok) {
    return { kind: 'slot_rejected', reason: decision.reason, alternatives: decision.alternatives }
  }

  const pendingApproval = agenda.requiresApproval
  const change = nextStatus(appt.status, input.source, pendingApproval, node.auto_confirm)
  const late = appt.scheduledAt.getTime() - input.now.getTime() < LATE_HOURS * 3600_000
  const who = input.source === 'client' ? 'el cliente' : 'el equipo'
  const after = change.status ?? appt.status
  const lostConfirmation = appt.status === 'confirmed' && after === 'scheduled'
  const note = [
    `Reprogramada por ${who}${late ? ' con menos de 24 h' : ''}`,
    input.reason ? `: ${input.reason}` : '',
    lostConfirmation
      ? `. La confirmación anterior era para el ${slotLabel(appt.scheduledAt, agenda.timezone)}: hay que volver a confirmarla`
      : '',
    after === 'confirmed' && input.source === 'client'
      ? '. Confirmada automáticamente (la agenda validó el horario)'
      : '',
    after === 'confirmed' && input.source === 'staff'
      ? '. Sigue confirmada (la movió el equipo)'
      : '',
  ].join('')
  let row: typeof appointments.$inferSelect | undefined
  try {
    row = await tx.transaction(async (sp) => {
      const [updated] = await sp
        .update(appointments)
        .set({
          scheduledAt: input.scheduledAt,
          assignedTo: decision.advisorId ?? appt.assignedTo,
          rescheduledCount: sql`${appointments.rescheduledCount} + 1`,
          rescheduledAt: input.now,
          reminderSent: false,
          reminder24hSent: false,
          reminder1hSent: false,
          clientConfirmation: 'not_requested',
          clientConfirmationAt: null,
          confirmationRequestedAt: null,
          outcomeRequestedAt: null,
          notes: sql`concat_ws(E'\n', nullif(${appointments.notes}, ''), ${note}::text)`,
          ...change,
        })
        .where(eq(appointments.id, appt.id))
        .returning()
      return updated
    })
  } catch (err) {
    if (!isSlotConflict(err)) throw err
    return {
      kind: 'slot_rejected',
      reason: 'slot_taken',
      alternatives: alternativesTo(await loadAgenda(tx, request), input.scheduledAt),
    }
  }
  if (!row) return { kind: 'not_found' }
  if (pendingApproval) {
    await emitDomainEvent(tx, input.tenantId, 'appointment.created', {
      appointmentId: row.id,
      requiresApproval: true,
      source: input.source === 'client' ? 'bot' : 'manual',
    })
  }
  await emitDomainEvent(tx, input.tenantId, 'appointment.rescheduled', {
    appointmentId: row.id,
    previousScheduledAt: appt.scheduledAt.toISOString(),
    requiresApproval: pendingApproval,
    source: input.source,
    previousStatus: appt.status,
  })
  await publishEvent(tx, input.tenantId, 'appointment.updated', {
    id: row.id,
    scheduledAt: row.scheduledAt.toISOString(),
    status: row.status as AppointmentStatus,
  })
  return {
    kind: 'rescheduled',
    row,
    previousScheduledAt: appt.scheduledAt,
    pendingApproval,
    maxReschedules: node.max_reschedules,
  }
}
