import { randomUUID } from 'node:crypto'
import type {
  AppointmentApprovalInput,
  AppointmentCalendarQuery,
  AppointmentCancelInput,
  AppointmentCompleteInput,
  AppointmentCreateInput,
  AppointmentCreateResult,
  AppointmentEscalateInput,
  AppointmentItem,
  AppointmentListQuery,
  AppointmentStatus,
  AppointmentUpdateInput,
  Paginated,
} from '@inmobiliaria/contracts'
import { paginated } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { audit, shallowDiff } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { publishEvent } from '../../realtime/hub'
import { readPublishedAssistantConfig } from '../assistant/runtime'
import { isSlotConflict } from './agenda'
import { lockAgenda } from './agenda-repo'
import { panelAgendaRequest as agendaReq, autoAdvisor, slotTakenError } from './agenda-service'
import { cancellationFields } from './cancellation'
import { toItem } from './mappers'
import * as repo from './repo'
import {
  type AppointmentAction,
  appendNote,
  appointmentTransitionError,
  formatSlots,
  isWithinAvailability,
  safeTimezone,
} from './rules'

/*
 * Citas / visitas. Reglas portadas de v1 (`create-appointment`) con correcciones:
 *  - La franja del propietario se valida en la zona horaria del TENANT (v1 usaba el offset del
 *    texto recibido: una fecha en UTC caía en otra franja).
 *  - Deduplicación ±24 h por lead (+propiedad) bajo un lock por lead (v1 tenía carrera).
 *  - Completar AGREGA notas (v1 sobrescribía); reprogramar reinicia los recordatorios.
 * Las notificaciones las hace el consumidor del outbox (aquí solo se emiten eventos).
 */

const NOT_FOUND = 'Cita'

async function loadItem(tx: Tx, id: string): Promise<AppointmentItem> {
  const row = await repo.findItem(tx, id)
  if (!row) throw errors.notFound(NOT_FOUND)
  return toItem(row)
}

async function emitRealtime(
  tx: Tx,
  scope: Scope,
  row: repo.AppointmentRow,
  type: 'appointment.created' | 'appointment.updated' = 'appointment.updated',
) {
  await publishEvent(tx, scope.auth.tenant.id, type, {
    id: row.id,
    scheduledAt: row.scheduledAt.toISOString(),
    status: row.status as AppointmentStatus,
  })
}

const invalid = (path: string, message: string) =>
  errors.validation(message, [{ path: [path], message }])

function assertFuture(date: Date) {
  if (date.getTime() <= Date.now()) {
    throw invalid('scheduledAt', 'La fecha de la cita debe ser futura')
  }
}

/**
 * Regla de aprobación del propietario. Devuelve si la cita queda `pending_approval`.
 * Fuera de su horario → 409 CONFLICT con las franjas disponibles. Sin franjas definidas no
 * se puede validar el horario: la cita queda pendiente de aprobación (v1 la rechazaba siempre).
 */
async function checkOwnerApproval(
  tx: Tx,
  scope: Scope,
  property: NonNullable<Awaited<ReturnType<typeof repo.propertyWithOwner>>>,
  at: Date,
): Promise<boolean> {
  if (!property.ownerId || !property.requiresVisitApproval) return false
  const slots = await repo.ownerSlots(tx, property.ownerId)
  if (slots.length === 0) return true
  const tz = safeTimezone(await repo.tenantTimezone(tx, scope.auth.tenant.id))
  if (!isWithinAvailability(at, tz, slots)) {
    throw errors.conflict(
      'El horario seleccionado está fuera de la disponibilidad del propietario',
      {
        requiresApproval: true,
        availableSlots: formatSlots(slots),
      },
    )
  }
  return true
}

export async function listAppointments(
  scope: Scope,
  q: AppointmentListQuery,
): Promise<Paginated<AppointmentItem>> {
  const { rows, total } = await scope.db.read((tx) => repo.list(tx, q, scope.auth.userId))
  return paginated(
    rows.map((r) => toItem(r)),
    total,
    q,
  )
}

export async function calendar(
  scope: Scope,
  q: AppointmentCalendarQuery,
): Promise<{ items: AppointmentItem[] }> {
  const rows = await scope.db.read((tx) => repo.calendar(tx, q, scope.auth.userId))
  return { items: rows.map((r) => toItem(r)) }
}

export async function getAppointment(scope: Scope, id: string): Promise<AppointmentItem> {
  return scope.db.read((tx) => loadItem(tx, id))
}

export async function createAppointment(
  scope: Scope,
  input: AppointmentCreateInput,
): Promise<AppointmentCreateResult> {
  if (input.skipOwnerApproval && scope.auth.role !== 'admin') {
    throw errors.forbidden('Solo un administrador puede omitir la aprobación del propietario')
  }
  const at = new Date(input.scheduledAt)
  assertFuture(at)
  return scope.db.run(async (tx) => {
    const lead = await repo.leadById(tx, input.leadId)
    if (!lead) throw invalid('leadId', 'Lead no encontrado')
    const property = input.propertyId ? await repo.propertyWithOwner(tx, input.propertyId) : null
    if (input.propertyId && !property) throw invalid('propertyId', 'Propiedad no encontrada')
    if (input.assignedTo && !(await repo.activeAdvisorExists(tx, input.assignedTo))) {
      throw invalid('assignedTo', 'Debe ser un administrador o agente activo')
    }

    await repo.lockLead(tx, input.leadId)
    await lockAgenda(tx, scope.auth.tenant.id)
    const dup = await repo.findNearby(tx, input.leadId, input.propertyId ?? null, at)
    if (dup) return { ...(await loadItem(tx, dup.id)), deduplicated: true }

    const pendingApproval =
      property && !input.skipOwnerApproval
        ? await checkOwnerApproval(tx, scope, property, at)
        : false
    // toda visita tiene asesor (la EXCLUDE por asesor no ve los NULL): el libre a esa hora.
    const assignedTo =
      input.assignedTo ??
      property?.contactForVisits ??
      (await autoAdvisor(tx, agendaReq(scope, input.leadId, input.propertyId ?? null, input), at))
    const status: AppointmentStatus = pendingApproval ? 'pending_approval' : input.status
    const { scheduling } = (await readPublishedAssistantConfig(tx, scope.auth.tenant.id)).config
      .nodes

    // un cupo, una cita (EXCLUDE de 0326). Savepoint: si choca, 409 con alternativas.
    let row: repo.AppointmentRow
    try {
      row = await tx.transaction((sp) =>
        repo.insert(sp, {
          tenantId: scope.auth.tenant.id,
          leadId: input.leadId,
          propertyId: input.propertyId ?? null,
          scheduledAt: at,
          durationMinutes: input.durationMinutes,
          bufferMinutes: scheduling.buffer_minutes,
          status,
          assignedTo,
          notes: input.notes ?? null,
          approvalToken: pendingApproval ? randomUUID() : null,
        }),
      )
    } catch (err) {
      if (!isSlotConflict(err)) throw err
      throw await slotTakenError(
        tx,
        {
          tenantId: scope.auth.tenant.id,
          propertyId: input.propertyId ?? null,
          leadId: input.leadId,
          advisorId: assignedTo,
          durationMinutes: input.durationMinutes,
          now: new Date(),
        },
        at,
      )
    }
    await audit(tx, scope, {
      action: 'appointment.created',
      entity: 'appointment',
      entityId: row.id,
      diff: {
        leadId: row.leadId,
        propertyId: row.propertyId,
        scheduledAt: row.scheduledAt.toISOString(),
        status,
        skipOwnerApproval: input.skipOwnerApproval || undefined,
      },
    })
    await emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.created', {
      appointmentId: row.id,
      requiresApproval: pendingApproval,
      source: 'manual',
    })
    await emitRealtime(tx, scope, row, 'appointment.created')
    return { ...(await loadItem(tx, row.id)), deduplicated: false }
  })
}

async function lockFor(tx: Tx, id: string, action: AppointmentAction) {
  const row = await repo.findById(tx, id, true)
  if (!row) throw errors.notFound(NOT_FOUND)
  const err = appointmentTransitionError(action, row.status)
  if (err) throw errors.invalidState(err)
  return row
}

/**
 * Reprogramar / reasignar / notas. Al cambiar fecha o propiedad: la fecha debe ser futura, se
 * reinician los recordatorios y, si el propietario exige aprobación, se valida su franja y la
 * cita vuelve a `pending_approval` (nuevo token) para que el propietario apruebe la nueva hora.
 */
export async function updateAppointment(
  scope: Scope,
  id: string,
  input: AppointmentUpdateInput,
): Promise<AppointmentItem> {
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, 'update')
    await lockAgenda(tx, scope.auth.tenant.id)
    const values: Partial<repo.AppointmentInsert> = {}
    if (input.assignedTo !== undefined) {
      if (input.assignedTo && !(await repo.activeAdvisorExists(tx, input.assignedTo))) {
        throw invalid('assignedTo', 'Debe ser un administrador o agente activo')
      }
      values.assignedTo = input.assignedTo
    }
    if (input.notes !== undefined) values.notes = input.notes
    if (input.durationMinutes !== undefined) values.durationMinutes = input.durationMinutes

    const newAt = input.scheduledAt ? new Date(input.scheduledAt) : null
    const timeChanged = newAt !== null && newAt.getTime() !== before.scheduledAt.getTime()
    const propertyChanged = input.propertyId !== undefined && input.propertyId !== before.propertyId
    let requestApproval = false
    if (timeChanged || propertyChanged) {
      const at = newAt ?? before.scheduledAt
      assertFuture(at)
      const propertyId = propertyChanged ? (input.propertyId ?? null) : before.propertyId
      const property = propertyId ? await repo.propertyWithOwner(tx, propertyId) : null
      if (propertyId && !property) throw invalid('propertyId', 'Propiedad no encontrada')
      const pending = property ? await checkOwnerApproval(tx, scope, property, at) : false
      Object.assign(values, {
        scheduledAt: at,
        propertyId,
        reminderSent: false,
        reminder24hSent: false,
        reminder1hSent: false,
        // la confirmación SÍ/NO y la pregunta de no-show eran de la hora anterior.
        clientConfirmation: 'not_requested',
        clientConfirmationAt: null,
        confirmationRequestedAt: null,
        outcomeRequestedAt: null,
        ...(timeChanged ? { rescheduledAt: new Date() } : {}),
      })
      if (pending) {
        requestApproval = true
        Object.assign(values, {
          status: 'pending_approval',
          approvalToken: randomUUID(),
          ownerNotifiedAt: null,
        })
      } else if (before.status === 'pending_approval') {
        // El nuevo inmueble no exige aprobación: la cita queda agendada.
        Object.assign(values, { status: 'scheduled', approvalToken: null })
      }
    }
    // sin asesor (pidió «automático» o el suyo fue eliminado) → el libre a esa hora.
    const finalAssigned = values.assignedTo !== undefined ? values.assignedTo : before.assignedTo
    if (!finalAssigned && (input.assignedTo === null || timeChanged || propertyChanged)) {
      const propertyId = values.propertyId !== undefined ? values.propertyId : before.propertyId
      values.assignedTo = await autoAdvisor(
        tx,
        {
          ...agendaReq(scope, before.leadId, propertyId, {
            durationMinutes: values.durationMinutes ?? before.durationMinutes,
          }),
          excludeAppointmentId: id,
        },
        values.scheduledAt ?? before.scheduledAt,
      )
    }
    if (Object.keys(values).length === 0) return loadItem(tx, id)
    let row: repo.AppointmentRow | null
    try {
      row = await tx.transaction((sp) => repo.update(sp, id, values))
    } catch (err) {
      if (!isSlotConflict(err)) throw err
      const at = values.scheduledAt ?? before.scheduledAt
      throw await slotTakenError(
        tx,
        {
          tenantId: scope.auth.tenant.id,
          propertyId: values.propertyId !== undefined ? values.propertyId : before.propertyId,
          leadId: before.leadId,
          advisorId: values.assignedTo !== undefined ? values.assignedTo : before.assignedTo,
          excludeAppointmentId: id,
          durationMinutes: values.durationMinutes ?? before.durationMinutes,
          now: new Date(),
        },
        at,
      )
    }
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'appointment.updated',
      entity: 'appointment',
      entityId: id,
      diff: shallowDiff(
        { ...before, scheduledAt: before.scheduledAt.toISOString() },
        { ...row, scheduledAt: row.scheduledAt.toISOString() },
        ['scheduledAt', 'propertyId', 'assignedTo', 'durationMinutes', 'notes', 'status'],
      ),
    })
    if (requestApproval) {
      // Nueva solicitud al propietario para la nueva hora/propiedad.
      await emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.created', {
        appointmentId: id,
        requiresApproval: true,
        source: 'manual',
      })
    }
    if (timeChanged) {
      await emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.rescheduled', {
        appointmentId: id,
        previousScheduledAt: before.scheduledAt.toISOString(),
        requiresApproval: requestApproval,
        previousStatus: before.status,
      })
    }
    await emitRealtime(tx, scope, row)
    return loadItem(tx, id)
  })
}

interface TransitionOptions {
  action: AppointmentAction
  values: (before: repo.AppointmentRow) => Partial<repo.AppointmentInsert>
  auditAction: string
  guard?: (before: repo.AppointmentRow) => void
  domainEvent?: (tx: Tx, before: repo.AppointmentRow) => Promise<void>
  diff?: Record<string, unknown>
}

async function transition(
  scope: Scope,
  id: string,
  opts: TransitionOptions,
): Promise<AppointmentItem> {
  return scope.db.run(async (tx) => {
    const before = await lockFor(tx, id, opts.action)
    opts.guard?.(before)
    const row = await repo.update(tx, id, opts.values(before))
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: opts.auditAction,
      entity: 'appointment',
      entityId: id,
      diff: { status: { from: before.status, to: row.status }, ...opts.diff },
    })
    await opts.domainEvent?.(tx, before)
    await emitRealtime(tx, scope, row)
    return loadItem(tx, id)
  })
}

export function confirmAppointment(scope: Scope, id: string) {
  return transition(scope, id, {
    action: 'confirm',
    auditAction: 'appointment.confirmed',
    values: () => ({ status: 'confirmed', approvalToken: null }),
    domainEvent: (tx) =>
      emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.confirmed', {
        appointmentId: id,
        by: 'agent',
      }),
  })
}

export function completeAppointment(scope: Scope, id: string, input: AppointmentCompleteInput) {
  return transition(scope, id, {
    action: 'complete',
    auditAction: 'appointment.completed',
    values: (b) => ({ status: 'completed', notes: appendNote(b.notes, input.notes) }),
    domainEvent: (tx) =>
      emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.completed', { appointmentId: id }),
  })
}

export function noShowAppointment(scope: Scope, id: string) {
  return transition(scope, id, {
    action: 'no_show',
    auditAction: 'appointment.no_show',
    guard: (b) => {
      if (b.scheduledAt.getTime() > Date.now()) {
        throw errors.invalidState('La cita aún no ha ocurrido')
      }
    },
    values: () => ({ status: 'no_show' }),
    domainEvent: (tx) =>
      emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.no_show', { appointmentId: id }),
  })
}

/** Cancela. Con `notify` (por defecto) el consumidor del outbox avisa a asesor y propietario. */
export function cancelAppointment(scope: Scope, id: string, input: AppointmentCancelInput) {
  return transition(scope, id, {
    action: 'cancel',
    auditAction: 'appointment.cancelled',
    diff: { reason: input.reason ?? null, notify: input.notify },
    values: (b) => ({
      status: 'cancelled',
      approvalToken: null,
      // trazabilidad (el equipo nunca es "tardía": eso es del cliente o del propietario).
      ...cancellationFields(b.scheduledAt, new Date(), 'staff', 0),
      notes: appendNote(b.notes, input.reason ? `Cancelada: ${input.reason}` : null),
    }),
    domainEvent: async (tx) => {
      if (!input.notify) return
      await emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.cancelled', {
        appointmentId: id,
        by: 'agent',
        ...(input.reason ? { reason: input.reason } : {}),
      })
    },
  })
}

export function escalateAppointment(scope: Scope, id: string, input: AppointmentEscalateInput) {
  return transition(scope, id, {
    action: 'escalate',
    auditAction: 'appointment.escalated',
    diff: { reason: input.reason ?? null },
    domainEvent: (tx) =>
      emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.escalated', {
        appointmentId: id,
        reason: input.reason ?? null,
      }),
    values: (b) => ({
      status: 'escalated',
      notes: appendNote(b.notes, input.reason ? `Escalada: ${input.reason}` : null),
    }),
  })
}

/** Decisión del propietario registrada por el equipo: aprobar → scheduled; rechazar → cancelled. */
export function approvalDecision(scope: Scope, id: string, input: AppointmentApprovalInput) {
  const approve = input.decision === 'approve'
  return transition(scope, id, {
    action: 'approval',
    auditAction: approve ? 'appointment.approved' : 'appointment.rejected',
    diff: { notes: input.notes ?? null },
    values: (b) => ({
      status: approve ? 'scheduled' : 'cancelled',
      approvalToken: null,
      ...(approve ? {} : cancellationFields(b.scheduledAt, new Date(), 'owner', 0)),
      notes: appendNote(
        b.notes,
        input.notes
          ? `${approve ? 'Aprobada' : 'Rechazada'} por el propietario: ${input.notes}`
          : null,
      ),
    }),
    domainEvent: (tx) =>
      approve
        ? emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.confirmed', {
            appointmentId: id,
            by: 'owner',
          })
        : emitDomainEvent(tx, scope.auth.tenant.id, 'appointment.cancelled', {
            appointmentId: id,
            by: 'owner',
            ...(input.notes ? { reason: input.notes } : {}),
          }),
  })
}
