import {
  APPOINTMENT_STATUS_LABELS,
  type AppointmentItem,
  type AppointmentStatus,
  appointmentCancelSchema,
  appointmentCreateSchema,
  appointmentRescheduleSchema,
  appointmentUpdateSchema,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import { rescheduleFromPanel } from '../../appointments/agenda-service'
import {
  cancelAppointment,
  confirmAppointment,
  createAppointment,
  getAppointment,
  updateAppointment,
} from '../../appointments/service'
import { localSlot, slotLabel } from '../../appointments/slot-time'
import { bold } from '../format'
import { dryRun } from './dry-run'
import { advisorOf, findAppointment, findLead, parseWhen } from './lookup'
import { type ActionCtx, type ActionDef, type Prepared, refuse, str } from './types'

/*
 * CITAS desde el copiloto con los MISMOS servicios del panel: agendar (`createAppointment`),
 * mover (`rescheduleFromPanel` para la hora, `updateAppointment` para el asesor), cancelar con
 * motivo (`cancelAppointment`) y confirmar (`confirmAppointment`). Fecha y hora en la zona de la
 * inmobiliaria (America/Bogota por defecto). La propuesta se valida con una PRUEBA EN SECO del
 * mismo servicio (dry-run.ts): horarios, choques, aprobación del propietario y transiciones de
 * estado se rechazan ANTES del SÍ con el mismo mensaje que daría el panel.
 */

const issues = (e: z.ZodError) =>
  e.issues
    .slice(0, 3)
    .map((i) => i.message)
    .join('; ')

const statusLabel = (s: string) => APPOINTMENT_STATUS_LABELS[s as AppointmentStatus] ?? s
const whereOf = (i: AppointmentItem) => (i.property ? ` · ${bold(i.property.title)}` : '')
const who = (i: AppointmentItem) => `${bold(i.lead.name ?? 'el cliente')}`

export const createAppointmentAction: ActionDef = {
  kind: 'create_appointment',
  description:
    'Agendar una cita (visita) de un cliente: fecha (date AAAA-MM-DD) y hora (time HH:MM, 24 h, hora de la inmobiliaria) OBLIGATORIAS; apartamento (P1…), asesor (U1…; si no lo dicen, el sistema elige uno libre), duración en minutos, notas y confirmed=true si ya quedó confirmada. Si el cliente no está en la lista, pasa lead_name o lead_phone.',
  params:
    '{"lead": "L1", "lead_name": null, "property": "P1", "date": "2026-12-10", "time": "15:00", "advisor": null, "duration": 60, "notes": null, "confirmed": false}',
  async prepare(ctx, params): Promise<Prepared> {
    const lead = await findLead(ctx, 'create_appointment', params)
    if (!lead.ok) return lead.prepared
    const propertyId =
      params.property === undefined || params.property === null || params.property === ''
        ? null
        : (ctx.refs.P.get(String(params.property)) ?? false)
    if (propertyId === false) return refuse('¿Cuál apartamento? No lo encontré.', 'not_found')
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false) return refuse('¿Con quién del equipo? No lo encontré.', 'not_found')
    const when = parseWhen(ctx, params.date, params.time)
    if (!when.ok) return when.prepared
    const parsed = appointmentCreateSchema.safeParse({
      leadId: lead.value.id,
      propertyId,
      scheduledAt: when.value.toISOString(),
      ...(params.duration ? { durationMinutes: params.duration } : {}),
      assignedTo: advisor ? advisor.id : undefined,
      notes: str(params.notes, 5000) || undefined,
      status: params.confirmed === true ? 'confirmed' : 'scheduled',
    })
    if (!parsed.success) return refuse(`No puedo agendar eso: ${issues(parsed.error)}`)
    // Mismo servicio, transacción deshecha: horarios, choques y propietario antes del SÍ.
    const dry = await dryRun(ctx.scope, (s) => createAppointment(s, parsed.data))
    const label = slotLabel(when.value, ctx.timezone)
    if (dry.deduplicated) {
      return refuse(
        `${lead.value.name ?? 'Ese cliente'} ya tiene una cita cerca de esa hora (${slotLabel(new Date(dry.scheduledAt), ctx.timezone)}): no agendé otra. Si quieres moverla, dime a qué hora.`,
        'conflict',
      )
    }
    return {
      ok: true,
      op: {
        kind: 'create_appointment',
        payload: { input: parsed.data, leadName: lead.value.name, label },
        summary: [
          `📅 Agendar cita de ${bold(lead.value.name ?? 'el cliente')}${whereOf(dry)}`,
          `• Cuándo: ${label} (${parsed.data.durationMinutes} min)`,
          `• Asesor: ${dry.assignedUser?.fullName ?? '(sin asignar)'}${advisor ? '' : ' (el que está libre a esa hora)'}`,
          `• Queda: ${statusLabel(dry.status)}`,
          ...(parsed.data.notes ? [`• Notas: ${parsed.data.notes}`] : []),
        ],
      },
    }
  },
  async execute(ctx, p) {
    const out = await createAppointment(ctx.scope, appointmentCreateSchema.parse(p.input))
    if (out.deduplicated)
      return `⚠️ ${p.leadName ?? 'El cliente'} ya tenía una cita a esa hora: no agendé otra`
    return `✅ Cita agendada: ${p.leadName ?? 'cliente'}, ${p.label} (${statusLabel(out.status).toLowerCase()})`
  },
}

async function current(ctx: ActionCtx, id: string) {
  return getAppointment(ctx.scope, id)
}

export const rescheduleAppointmentAction: ActionDef = {
  kind: 'reschedule_appointment',
  description:
    'Mover (reprogramar) una cita abierta (A1…; o del cliente L1/lead_name, si tiene una sola): nueva fecha y/o hora (si solo dicen la hora, el mismo día) y/o cambiar el asesor (U1…). reason = motivo opcional.',
  params:
    '{"appointment": "A1", "lead": null, "date": "2026-12-11", "time": "10:00", "advisor": null, "reason": null}',
  async prepare(ctx, params) {
    const found = await findAppointment(ctx, 'reschedule_appointment', params)
    if (!found.ok) return found.prepared
    const before = await current(ctx, found.value.id)
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false) return refuse('¿Con quién del equipo? No lo encontré.', 'not_found')
    const wantsTime = Boolean(params.date || params.time)
    if (!wantsTime && !advisor) return refuse('¿Para cuándo la muevo? Dime el día y la hora.')
    let at: Date | null = null
    if (wantsTime) {
      const day = params.date || localSlot(new Date(before.scheduledAt), ctx.timezone).ymd
      const when = parseWhen(ctx, day, params.time)
      if (!when.ok) return when.prepared
      at = when.value
    }
    const move = appointmentRescheduleSchema.safeParse({
      scheduledAt: (at ?? new Date(before.scheduledAt)).toISOString(),
      reason: str(params.reason, 500) || undefined,
    })
    if (!move.success) return refuse(`No puedo moverla: ${issues(move.error)}`)
    const assign = advisor ? appointmentUpdateSchema.parse({ assignedTo: advisor.id }) : null
    await dryRun(ctx.scope, async (s) => {
      if (at) await rescheduleFromPanel(s, before.id, move.data)
      if (assign) await updateAppointment(s, before.id, assign)
    })
    const fromLabel = slotLabel(new Date(before.scheduledAt), ctx.timezone)
    return {
      ok: true,
      op: {
        kind: 'reschedule_appointment',
        payload: {
          appointmentId: before.id,
          move: at ? move.data : null,
          assign,
          leadName: before.lead.name,
          label: at ? slotLabel(at, ctx.timezone) : fromLabel,
          advisorName: advisor ? advisor.name : null,
        },
        summary: [
          `🔁 Mover la cita de ${who(before)}${whereOf(before)}`,
          ...(at ? [`• Cuándo: ${fromLabel} → *${slotLabel(at, ctx.timezone)}*`] : []),
          ...(advisor
            ? [
                `• Asesor: ${before.assignedUser?.fullName ?? '(sin asignar)'} → ${bold(advisor.name)}`,
              ]
            : []),
          ...(move.data.reason ? [`• Motivo: ${move.data.reason}`] : []),
        ],
      },
    }
  },
  async execute(ctx, p) {
    const id = String(p.appointmentId)
    if (p.move) await rescheduleFromPanel(ctx.scope, id, appointmentRescheduleSchema.parse(p.move))
    if (p.assign) await updateAppointment(ctx.scope, id, appointmentUpdateSchema.parse(p.assign))
    return `✅ Cita de ${p.leadName ?? 'el cliente'} movida: ${p.label}${p.advisorName ? ` con ${p.advisorName}` : ''}`
  },
}

export const cancelAppointmentAction: ActionDef = {
  kind: 'cancel_appointment',
  description:
    'Cancelar una cita abierta (A1…; o del cliente si tiene una sola) con su MOTIVO (obligatorio: si no lo dicen, pregúntalo). notify=false para no avisar al asesor y al propietario.',
  params: '{"appointment": "A1", "lead": null, "reason": "el cliente ya no puede", "notify": true}',
  async prepare(ctx, params) {
    const found = await findAppointment(ctx, 'cancel_appointment', params)
    if (!found.ok) return found.prepared
    const reason = str(params.reason, 500)
    if (!reason) return refuse('¿Por qué se cancela? Dime el motivo y la cancelo.')
    const input = appointmentCancelSchema.safeParse({ reason, notify: params.notify !== false })
    if (!input.success) return refuse(`No puedo cancelarla: ${issues(input.error)}`)
    const before = await current(ctx, found.value.id)
    await dryRun(ctx.scope, (s) => cancelAppointment(s, before.id, input.data))
    const label = slotLabel(new Date(before.scheduledAt), ctx.timezone)
    return {
      ok: true,
      op: {
        kind: 'cancel_appointment',
        payload: { appointmentId: before.id, input: input.data, leadName: before.lead.name, label },
        summary: [
          `❌ Cancelar la cita de ${who(before)} del ${label}${whereOf(before)}`,
          `• Motivo: ${reason}`,
          `• Avisar al asesor y al propietario: ${input.data.notify ? 'Sí' : 'No'}`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    await cancelAppointment(
      ctx.scope,
      String(p.appointmentId),
      appointmentCancelSchema.parse(p.input),
    )
    return `✅ Cita de ${p.leadName ?? 'el cliente'} del ${p.label} cancelada`
  },
}

export const confirmAppointmentAction: ActionDef = {
  kind: 'confirm_appointment',
  description:
    'Confirmar una cita agendada, pendiente de aprobación o escalada (A1…; o del cliente si tiene una sola).',
  params: '{"appointment": "A1", "lead": null}',
  async prepare(ctx, params) {
    const found = await findAppointment(ctx, 'confirm_appointment', params)
    if (!found.ok) return found.prepared
    const before = await current(ctx, found.value.id)
    await dryRun(ctx.scope, (s) => confirmAppointment(s, before.id))
    const label = slotLabel(new Date(before.scheduledAt), ctx.timezone)
    return {
      ok: true,
      op: {
        kind: 'confirm_appointment',
        payload: { appointmentId: before.id, leadName: before.lead.name, label },
        summary: [
          `✔️ Confirmar la cita de ${who(before)} del ${label}${whereOf(before)} (hoy: ${statusLabel(before.status).toLowerCase()})`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    await confirmAppointment(ctx.scope, String(p.appointmentId))
    return `✅ Cita de ${p.leadName ?? 'el cliente'} del ${p.label} confirmada`
  },
}
