import { ok } from '@inmobiliaria/contracts'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import { appointments, properties } from '../../../db/schema'
import { AppError, errors } from '../../../lib/errors'
import { loadAgenda, offeredSlots } from '../../appointments/agenda'
import { rescheduleAppointment } from '../../appointments/reschedule'
import {
  ACTIVE_APPOINTMENT_STATUSES,
  botReminderPlan,
  loadAppointmentReminders,
  recordAttendance,
} from '../../messaging/appointments'
import { requestAvailabilityInquiry } from '../../messaging/availability-inquiry'
import { createEscalationDedup } from '../../messaging/escalations'
import { botPropertyStatus, isAvailableStatus } from '../../messaging/property-availability'
import { assertTenant, assertTurnLead, requireTurn } from '../auth'
import * as s from '../schemas'
import { checkRequested } from './requested-slot'
import {
  type BotRouteContext,
  type BotRouter,
  jsonBody,
  parse,
  propertyUnavailableBody,
  slotRejectedBody,
} from './shared'

/*
 * Agenda del asistente: cupos libres (`get-free-slots`, reemplaza a
 * `get-owner-availability` en `consultar_disponibilidad`), reprogramar (`reprogramar_cita`) y
 * respuesta SÍ/NO al recordatorio (`confirmar_asistencia`). Todo acotado al lead del turno
 * (SEC-27): una cita de otro lead es "inexistente" (mismo 404).
 */

/** Cita activa más próxima del lead (si no se indicó cuál). */
async function nextActiveAppointment(
  tx: Parameters<Parameters<BotRouteContext['run']>[1]>[0],
  leadId: string,
  now: Date,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.leadId, leadId),
        inArray(appointments.status, ACTIVE_APPOINTMENT_STATUSES),
        gt(appointments.scheduledAt, now),
      ),
    )
    .orderBy(asc(appointments.scheduledAt))
    .limit(1)
  return row?.id ?? null
}

export function registerAgendaRoutes(r: BotRouter, { run, now }: BotRouteContext) {
  r.post('/get-free-slots', async (c) => {
    const body = parse(s.freeSlotsBotSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    // Sin lead es una consulta de catálogo; con lead, exige su turno (como B.6).
    if (body.lead_id) assertTurnLead(c.var.bot, { leadId: body.lead_id })
    const leadId = body.lead_id ?? c.var.bot.turn?.leadId ?? null
    const data = await run(body.tenant_id, async (tx) => {
      const [prop] = await tx
        .select({ id: properties.id, status: botPropertyStatus })
        .from(properties)
        .where(and(eq(properties.id, body.property_id), eq(properties.tenantId, body.tenant_id)))
      if (!prop) throw errors.notFound('Propiedad')
      if (!isAvailableStatus(prop.status)) return null
      const agenda = await loadAgenda(tx, {
        tenantId: body.tenant_id,
        propertyId: prop.id,
        leadId,
        now: now(),
      })
      // con `at` se verifica ESA hora (mismo `decideSlot` que create-appointment) y, si no
      // sirve, vienen sus alternativas; sin `at`, la muestra de cupos de siempre.
      const requested = body.at ? checkRequested(agenda, body.at) : null
      const slots = requested
        ? []
        : offeredSlots(agenda, { limit: body.limit, fromYmd: body.date_from })
      const none = requested
        ? !requested.available && !requested.alternatives?.length
        : slots.length === 0
      // Sin ningún cupo → consulta automática al asesor (máx. 1 por propiedad y día).
      if (none) {
        await requestAvailabilityInquiry(tx, {
          tenantId: body.tenant_id,
          propertyId: prop.id,
          leadId,
          now: now(),
        })
      }
      return {
        timezone: agenda.timezone,
        duration_minutes: agenda.input.rules.durationMinutes,
        requires_approval: agenda.requiresApproval,
        ...(requested ? { requested } : { slots }),
        ...(none
          ? {
              message:
                'No hay cupos libres en los próximos días. Ofrece que un asesor lo contacte para acordar la visita.',
            }
          : {}),
      }
    })
    if (data === null) return c.json(propertyUnavailableBody(), 409)
    return c.json(ok(data))
  })

  r.post('/reschedule-appointment', async (c) => {
    const body = parse(s.rescheduleAppointmentSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const at = new Date(body.scheduled_at)
    const out = await run(body.tenant_id, async (tx) => {
      const id = body.appointment_id ?? (await nextActiveAppointment(tx, turn.leadId, now()))
      if (!id) throw errors.notFound('Cita')
      const [own] = await tx
        .select({ leadId: appointments.leadId })
        .from(appointments)
        .where(and(eq(appointments.id, id), eq(appointments.tenantId, body.tenant_id)))
      if (!own || own.leadId !== turn.leadId) throw errors.notFound('Cita')
      const result = await rescheduleAppointment(tx, {
        tenantId: body.tenant_id,
        appointmentId: id,
        scheduledAt: at,
        now: now(),
        source: 'client',
        reason: body.reason ?? null,
      })
      if (result.kind === 'limit') {
        // Pasado el tope del nodo: lo decide una persona (escalación, sin mover la cita).
        await createEscalationDedup(
          tx,
          body.tenant_id,
          {
            leadId: turn.leadId,
            propertyId: result.row.propertyId,
            reason: 'complex_question',
            reasonDetail: `El cliente quiere reprogramar otra vez su visita (ya se reprogramó ${result.maxReschedules} veces, el máximo). Pidió: ${body.scheduled_at}${body.reason ? ` (${body.reason})` : ''}.`,
            priority: 'normal',
            origin: 'automatic',
          },
          now(),
        )
      }
      if (result.kind !== 'rescheduled') return result
      // el plan de recordatorios se recalcula con la nueva hora (la reprogramación los reinicia).
      const when = now()
      const r = await loadAppointmentReminders(tx, body.tenant_id, result.row, when)
      return { ...result, reminders: botReminderPlan(r.plan, when, r.timeZone) }
    })
    switch (out.kind) {
      case 'not_found':
        throw errors.notFound('Cita')
      case 'invalid_state':
        throw new AppError(
          409,
          'INVALID_STATE',
          `La cita está ${out.status}: no se puede reprogramar`,
        )
      case 'disabled':
        return c.json(
          {
            success: false,
            error: {
              code: 'RESCHEDULE_DISABLED',
              message:
                'La inmobiliaria no permite reprogramar por este medio: ofrece que un asesor lo contacte.',
            },
          },
          409,
        )
      case 'limit':
        return c.json(
          {
            success: false,
            reason: 'reschedule_limit',
            escalated: true,
            error: {
              code: 'RESCHEDULE_LIMIT',
              message: `La visita ya se reprogramó ${out.maxReschedules} veces (máximo). Un asesor contactará al cliente para acordarla.`,
            },
          },
          409,
        )
      case 'slot_rejected':
        return c.json(slotRejectedBody(out), 409)
      case 'rescheduled':
        return c.json(
          ok({
            appointment_id: out.row.id,
            scheduled_at: out.row.scheduledAt.toISOString(),
            previous_scheduled_at: out.previousScheduledAt.toISOString(),
            status: out.row.status,
            pending_approval: out.pendingApproval,
            rescheduled_count: out.row.rescheduledCount,
            max_reschedules: out.maxReschedules,
            reminders: out.reminders,
          }),
        )
    }
  })

  r.post('/confirm-attendance', async (c) => {
    const body = parse(s.confirmAttendanceSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const out = await run(body.tenant_id, async (tx) => {
      const id = body.appointment_id ?? (await nextActiveAppointment(tx, turn.leadId, now()))
      if (!id) return { kind: 'not_found' as const }
      return recordAttendance(tx, {
        tenantId: body.tenant_id,
        appointmentId: id,
        leadId: turn.leadId,
        response: body.response,
        via: 'assistant',
        note: body.note ?? null,
        now: now(),
      })
    })
    if (out.kind === 'not_found') throw errors.notFound('Cita')
    if (out.kind === 'invalid_state') {
      throw new AppError(
        409,
        'INVALID_STATE',
        `La cita está ${out.status}: no hay asistencia que registrar`,
      )
    }
    return c.json(
      ok({
        appointment_id: out.appointmentId,
        recorded: out.recorded,
        status: out.status,
        already: out.already,
        offer_rebook: out.offerRebook,
      }),
    )
  })
}
