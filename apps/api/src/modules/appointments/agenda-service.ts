import type {
  AppointmentItem,
  AppointmentRescheduleInput,
  FreeSlots,
  FreeSlotsQuery,
  SlotRejectionReason,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { audit } from '../../lib/audit'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import {
  type AgendaRequest,
  alternativesTo,
  freeAdvisorAt,
  loadAgenda,
  offeredSlots,
  SLOT_REJECTION_MESSAGES,
} from './agenda'
import { toItem } from './mappers'
import * as repo from './repo'
import { rescheduleAppointment } from './reschedule'
import { appointmentTransitionError } from './rules'

/*
 * Agenda en el panel: cupos libres y reprogramar con la MISMA regla que el asistente
 * (`agenda.ts`, `reschedule.ts`). Las fechas del panel se comparan con el reloj del servidor.
 */

/** 409 de cupo con `details: { reason, alternatives }` (SlotConflictDetails). */
export function slotError(
  reason: SlotRejectionReason,
  alternatives: ReturnType<typeof alternativesTo>,
) {
  return new AppError(
    409,
    reason === 'slot_taken' ? 'SLOT_TAKEN' : 'SLOT_UNAVAILABLE',
    SLOT_REJECTION_MESSAGES[reason],
    { reason, alternatives },
  )
}

/** Otra cita tomó el cupo (23P01): 409 con alternativas recalculadas para esa hora. */
export async function slotTakenError(tx: Tx, req: AgendaRequest, at: Date) {
  return slotError('slot_taken', alternativesTo(await loadAgenda(tx, req), at))
}

/** Petición de agenda de una cita del panel (reloj del servidor). */
export const panelAgendaRequest = (
  scope: Scope,
  leadId: string,
  propertyId: string | null,
  v: { durationMinutes?: number },
): AgendaRequest => ({
  tenantId: scope.auth.tenant.id,
  propertyId,
  leadId,
  durationMinutes: v.durationMinutes,
  now: new Date(),
})

/**
 * asesor libre para una cita del panel a esa hora (toda visita activa tiene asesor). Nadie
 * libre → 409 SLOT_TAKEN con alternativas (como si otra solicitud hubiera tomado el cupo).
 */
export async function autoAdvisor(tx: Tx, req: AgendaRequest, at: Date): Promise<string> {
  const agenda = await loadAgenda(tx, { ...req, until: at })
  const id = freeAdvisorAt(agenda, at)
  if (!id) throw slotError('slot_taken', alternativesTo(agenda, at))
  return id
}

export function freeSlots(scope: Scope, q: FreeSlotsQuery): Promise<FreeSlots> {
  return scope.db.read(async (tx) => {
    if (q.propertyId && !(await repo.propertyWithOwner(tx, q.propertyId))) {
      throw errors.notFound('Propiedad')
    }
    const agenda = await loadAgenda(tx, {
      tenantId: scope.auth.tenant.id,
      propertyId: q.propertyId ?? null,
      leadId: q.leadId ?? null,
      advisorId: q.assignedTo ?? null,
      now: new Date(),
    })
    return {
      timezone: agenda.timezone,
      durationMinutes: agenda.input.rules.durationMinutes,
      bufferMinutes: agenda.input.rules.bufferMinutes,
      requiresApproval: agenda.requiresApproval,
      slots: offeredSlots(agenda, { limit: q.limit, fromYmd: q.dateFrom }),
    }
  })
}

export function rescheduleFromPanel(
  scope: Scope,
  id: string,
  input: AppointmentRescheduleInput,
): Promise<AppointmentItem> {
  return scope.db.run(async (tx) => {
    const result = await rescheduleAppointment(tx, {
      tenantId: scope.auth.tenant.id,
      appointmentId: id,
      scheduledAt: new Date(input.scheduledAt),
      now: new Date(),
      source: 'staff',
      reason: input.reason ?? null,
    })
    switch (result.kind) {
      case 'not_found':
        throw errors.notFound('Cita')
      case 'invalid_state':
        throw errors.invalidState(
          appointmentTransitionError('update', result.status) ?? 'No se puede reprogramar',
        )
      case 'slot_rejected':
        throw slotError(result.reason, result.alternatives)
      case 'disabled':
      case 'limit':
        // Solo aplican al chat; el equipo siempre puede reprogramar.
        throw errors.invalidState('No se puede reprogramar')
      case 'rescheduled': {
        await audit(tx, scope, {
          action: 'appointment.rescheduled',
          entity: 'appointment',
          entityId: id,
          diff: {
            scheduledAt: {
              from: result.previousScheduledAt.toISOString(),
              to: result.row.scheduledAt.toISOString(),
            },
            rescheduledCount: result.row.rescheduledCount,
            pendingApproval: result.pendingApproval || undefined,
          },
        })
        const row = await repo.findItem(tx, id)
        if (!row) throw errors.notFound('Cita')
        return toItem(row)
      }
    }
  })
}
