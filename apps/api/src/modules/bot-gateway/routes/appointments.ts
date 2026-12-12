import { ok } from '@inmobiliaria/contracts'
import { and, asc, eq, gte, lte } from 'drizzle-orm'
import { appointments, leads, owners, properties } from '../../../db/schema'
import { emitDomainEvent } from '../../../lib/domain-events'
import { AppError, errors } from '../../../lib/errors'
import { cancellationFields, cancelledByOf } from '../../appointments/cancellation'
import { readPublishedAssistantConfig } from '../../assistant/runtime'
import {
  appendNote,
  botReminderPlan,
  createAppointment,
  loadAppointment,
  loadAppointmentReminders,
  noticeAppointmentCreated,
  ownerSlots,
  transitionAppointment,
} from '../../messaging/appointments'
import { requestAvailabilityInquiry } from '../../messaging/availability-inquiry'
import { approximateLabel, shareableAddress } from '../../messaging/location-privacy'
import { withKeyLock } from '../../messaging/locks'
import { botPropertyStatus, isAvailableStatus } from '../../messaging/property-availability'
import { assertTenant, assertTurnLead, requireTurn } from '../auth'
import * as s from '../schemas'
import {
  type BotRouteContext,
  type BotRouter,
  jsonBody,
  parse,
  propertyUnavailableBody,
  slotRejectedBody,
} from './shared'

// Citas: crear (B.5), disponibilidad del propietario (B.6), listar (B.8), cancelar (B.9) y
// notificar (B.10).

export function registerAppointmentRoutes(r: BotRouter, { deps, run, now }: BotRouteContext) {
  // B.5 (con validación de cupo; 409 SLOT_TAKEN / SLOT_UNAVAILABLE con alternativas)
  r.post('/create-appointment', async (c) => {
    const body = parse(s.createAppointmentSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    assertTurnLead(c.var.bot, { leadId: body.lead_id })
    const result = await run(body.tenant_id, async (tx) => {
      const created = await createAppointment(
        tx,
        body.tenant_id,
        {
          leadId: body.lead_id,
          propertyId: body.property_id,
          advisorId: body.advisor_id,
          scheduledAt: body.scheduled_at,
          notes: body.notes,
          clientName: body.client_name,
        },
        now(),
      )
      // Sin ningún cupo en el horizonte → consulta al asesor (máx. 1 por propiedad y día).
      if (
        created.kind === 'slot_rejected' &&
        created.alternatives.length === 0 &&
        body.property_id
      ) {
        await requestAvailabilityInquiry(tx, {
          tenantId: body.tenant_id,
          propertyId: body.property_id,
          leadId: body.lead_id,
          now: now(),
        })
      }
      // el plan REAL de recordatorios de esta cita (el Empleado IA no promete otros).
      const appt =
        created.kind === 'created'
          ? created.detail.appt
          : created.kind === 'deduplicated'
            ? created.appt
            : null
      const at = now()
      const reminders = appt
        ? await loadAppointmentReminders(tx, body.tenant_id, appt, at).then((r) =>
            botReminderPlan(r.plan, at, r.timeZone),
          )
        : null
      return { ...created, reminders }
    })
    switch (result.kind) {
      case 'not_found':
        return c.json(
          { success: false, error: { code: 'NOT_FOUND', message: `${result.what} not found` } },
          404,
        )
      case 'property_unavailable':
        return c.json(propertyUnavailableBody(result.status), 409)
      case 'past':
        return c.json(
          {
            success: false,
            error: { code: 'VALIDATION_ERROR', message: 'scheduled_at must be in the future' },
          },
          400,
        )
      case 'slot_rejected':
        return c.json(slotRejectedBody(result), 409)
      case 'deduplicated':
        return c.json(
          ok({
            appointment_id: result.appt.id,
            appointment: {
              id: result.appt.id,
              scheduled_at: result.appt.scheduledAt.toISOString(),
              status: result.appt.status,
              notes: result.appt.notes,
            },
            deduplicated: true,
            note: 'Ya tienes una cita agendada para esta propiedad en las próximas 24 horas',
            reminders: result.reminders,
          }),
        )
      case 'created': {
        const d = result.detail
        return c.json(
          ok({
            appointment_id: d.appt.id,
            pending_approval: result.pendingApproval,
            reminders: result.reminders,
            // el lead no tiene celular (WhatsApp lo ocultó): el Empleado IA debe pedirlo.
            ...(d.lead.phone ? {} : { missing_phone: true }),
            appointment: {
              id: d.appt.id,
              scheduled_at: d.appt.scheduledAt.toISOString(),
              duration_minutes: d.appt.durationMinutes,
              status: d.appt.status,
              notes: d.appt.notes,
              lead: { id: d.lead.id, name: d.lead.name, phone: d.lead.phone },
              // Aproximada = sin dirección hasta confirmar (nace confirmada solo con
              // la confirmación automática del nodo Agendamiento).
              property: d.property
                ? {
                    id: d.property.id,
                    title: d.property.title,
                    address: shareableAddress({
                      address: d.property.address,
                      precision: d.property.locationPrecision === 'exact' ? 'exact' : 'approximate',
                      confirmedVisit: d.appt.status === 'confirmed',
                    }),
                  }
                : null,
              advisor: d.advisor
                ? { id: d.advisor.id, full_name: d.advisor.fullName, phone: d.advisor.phone }
                : null,
            },
          }),
          201,
        )
      }
    }
  })

  // B.6
  r.post('/get-owner-availability', async (c) => {
    const body = parse(s.ownerAvailabilitySchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    // Sin lead es una consulta de catálogo; con lead (aviso al asesor), exige su turno.
    if (body.lead_id) assertTurnLead(c.var.bot, { leadId: body.lead_id })
    const data = await run(body.tenant_id, async (tx) => {
      const [prop] = await tx
        .select({
          id: properties.id,
          status: botPropertyStatus,
          ownerId: owners.id,
          ownerName: owners.name,
          requires: owners.requiresVisitApproval,
        })
        .from(properties)
        .leftJoin(owners, eq(owners.id, properties.ownerId))
        .where(and(eq(properties.id, body.property_id), eq(properties.tenantId, body.tenant_id)))
      if (!prop) throw errors.notFound('Propiedad')
      // Sin horarios ni consulta al asesor para una propiedad que ya no está activa.
      if (!isAvailableStatus(prop.status)) return { unavailable: prop.status }
      if (!prop.ownerId || !prop.requires) return { requires_approval: false }
      const slots = await ownerSlots(tx, prop.ownerId)
      // Sin horarios → consulta automática al asesor (máx. 1 por propiedad y día).
      if (slots.length === 0) {
        await requestAvailabilityInquiry(tx, {
          tenantId: body.tenant_id,
          propertyId: prop.id,
          leadId: body.lead_id ?? null,
          now: now(),
        })
      }
      return {
        requires_approval: true,
        owner_name: prop.ownerName,
        slots,
      }
    })
    if ('unavailable' in data) return c.json(propertyUnavailableBody(data.unavailable), 409)
    return c.json(ok(data))
  })

  // B.8
  r.get('/get-appointments', async (c) => {
    const q = parse(s.appointmentsQuerySchema, c.req.query())
    assertTenant(c.var.bot, q.tenant_id)
    // SEC-27: SOLO las citas del lead del turno (aunque no se pida lead_id).
    const leadId = assertTurnLead(c.var.bot, { leadId: q.lead_id }).leadId
    const rows = await run(q.tenant_id, async (tx) => {
      const conds = [eq(appointments.tenantId, q.tenant_id)]
      conds.push(eq(appointments.leadId, leadId))
      if (q.status) conds.push(eq(appointments.status, q.status))
      if (q.date_from) conds.push(gte(appointments.scheduledAt, new Date(q.date_from)))
      if (q.date_to) conds.push(lte(appointments.scheduledAt, new Date(q.date_to)))
      return tx
        .select({
          id: appointments.id,
          scheduled_at: appointments.scheduledAt,
          status: appointments.status,
          notes: appointments.notes,
          lead: { id: leads.id, name: leads.name, phone: leads.phone },
          property: {
            id: properties.id,
            title: properties.title,
            address: properties.address,
            status: botPropertyStatus,
            locationPrecision: properties.locationPrecision,
            zone: properties.zone,
            city: properties.city,
          },
        })
        .from(appointments)
        .innerJoin(leads, eq(leads.id, appointments.leadId))
        .leftJoin(properties, eq(properties.id, appointments.propertyId))
        .where(and(...conds))
        .orderBy(asc(appointments.scheduledAt))
        .limit(50)
    })
    return c.json(
      ok({
        appointments: rows.map(({ property, ...a }) => ({
          ...a,
          property: property?.id
            ? {
                id: property.id,
                title: property.title,
                // Dirección exacta solo si es exacta o ESTA visita está confirmada.
                address: shareableAddress({
                  address: property.address,
                  precision: property.locationPrecision === 'exact' ? 'exact' : 'approximate',
                  confirmedVisit: a.status === 'confirmed',
                }),
                location_label: approximateLabel(property.zone, property.city),
                available: isAvailableStatus(property.status),
              }
            : null,
        })),
      }),
    )
  })

  // B.9
  r.patch('/cancel-appointment', async (c) => {
    const body = parse(s.cancelAppointmentSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const out = await run(body.tenant_id, async (tx) => {
      const [appt] = await tx
        .select()
        .from(appointments)
        .where(
          and(eq(appointments.id, body.appointment_id), eq(appointments.tenantId, body.tenant_id)),
        )
      if (!appt) throw errors.notFound('Cita')
      // La cita de otro lead es "inexistente" (mismo 404).
      if (appt.leadId !== turn.leadId) throw errors.notFound('Cita')
      if (appt.status === 'cancelled')
        return { appointment_id: appt.id, status: 'cancelled', deduplicated: true }
      if (appt.status === 'completed')
        throw new AppError(409, 'INVALID_STATE', 'La cita ya se realizó y no se puede cancelar')
      // quién y cuándo; tardía = faltaban menos horas que `late_cancel_hours` del nodo.
      const { scheduling } = (await readPublishedAssistantConfig(tx, body.tenant_id)).config.nodes
      const cancel = cancellationFields(
        appt.scheduledAt,
        now(),
        cancelledByOf(body.cancelled_by),
        scheduling.late_cancel_hours,
      )
      const row = await transitionAppointment(
        tx,
        appt.id,
        ['scheduled', 'confirmed', 'pending_approval', 'escalated', 'no_show'],
        'cancelled',
        { ...cancel, approvalToken: null },
      )
      if (!row) return { appointment_id: appt.id, status: 'cancelled', deduplicated: true }
      const who = body.cancelled_by === 'client' ? 'cliente' : body.cancelled_by
      await appendNote(
        tx,
        appt.id,
        `Cancelada por ${who}${cancel.cancelledLate ? ' (tardía)' : ''}: ${body.reason ?? 'sin motivo'}`,
      )
      await emitDomainEvent(tx, body.tenant_id, 'appointment.cancelled', {
        appointmentId: appt.id,
        by: body.cancelled_by,
        reason: body.reason,
        late: cancel.cancelledLate,
      })
      return {
        appointment_id: appt.id,
        status: 'cancelled',
        late: cancel.cancelledLate,
        offer_rebook: scheduling.offer_rebook_on_cancel,
      }
    })
    return c.json(ok(out))
  })

  // B.10
  r.post('/notify-appointment', async (c) => {
    const body = parse(s.notifyAppointmentSchema, await jsonBody(c))
    assertTenant(c.var.bot, body.tenant_id)
    const turn = requireTurn(c.var.bot)
    const exists = await run(body.tenant_id, (tx) => loadAppointment(tx, body.appointment_id))
    if (!exists || exists.appt.tenantId !== body.tenant_id) throw errors.notFound('Cita')
    if (exists.appt.leadId !== turn.leadId) throw errors.notFound('Cita')
    const res = await withKeyLock(deps, `appt-notice:${body.appointment_id}`, () =>
      noticeAppointmentCreated(deps, body.tenant_id, body.appointment_id, 'bot'),
    )
    return c.json(
      ok({
        whatsapp_sent: res?.whatsapp_sent ?? false,
        meta_whatsapp_sent: res?.whatsapp_sent ?? false,
        email_sent: res?.email_sent ?? false,
        owner_notified: res?.owner_notified ?? false,
        property_available: res?.property_available ?? true,
      }),
    )
  })
}
