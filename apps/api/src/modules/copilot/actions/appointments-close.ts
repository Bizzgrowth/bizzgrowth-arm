import { appointmentCompleteSchema } from '@inmobiliaria/contracts'
import { completeAppointment, getAppointment, noShowAppointment } from '../../appointments/service'
import { slotLabel } from '../../appointments/slot-time'
import { bold } from '../format'
import { dryRun } from './dry-run'
import { findAppointment } from './lookup'
import { type ActionDef, refuse, str } from './types'

/*
 * CERRAR una cita que ya pasó desde WhatsApp, con los
 * MISMOS servicios del panel (Agenda › «Realizada» / «No asistió»): `completeAppointment` (la nota
 * se AGREGA a las de la cita) y `noShowAppointment` (el servicio exige que la hora ya haya pasado).
 * Permiso `appointments:write` (registry.ts). La cita se busca entre las ABIERTAS recientes (de los
 * últimos 14 días hasta hoy): el contexto solo trae las próximas. Una prueba en seco del mismo
 * servicio rechaza antes del SÍ lo que el panel también rechazaría (estado, hora futura).
 */

const RECENT = { recent: true } as const

export const completeAppointmentAction: ActionDef = {
  kind: 'complete_appointment',
  description:
    'Marcar como REALIZADA una cita que ya pasó (del cliente: L1… o lead_name/lead_phone; o A1…), con una nota opcional de cómo fue la visita (notes).',
  params:
    '{"appointment": null, "lead": "L1", "lead_name": null, "notes": "le gustó, pide rebaja"}',
  async prepare(ctx, params) {
    const found = await findAppointment(ctx, 'complete_appointment', params, RECENT)
    if (!found.ok) return found.prepared
    const input = appointmentCompleteSchema.safeParse({
      notes: str(params.notes, 5000) || undefined,
    })
    if (!input.success) return refuse('Esa nota no es válida (máximo 5.000 caracteres).')
    const before = await getAppointment(ctx.scope, found.value.id)
    await dryRun(ctx.scope, (s) => completeAppointment(s, before.id, input.data))
    const label = slotLabel(new Date(before.scheduledAt), ctx.timezone)
    const where = before.property ? ` · ${bold(before.property.title)}` : ''
    return {
      ok: true,
      op: {
        kind: 'complete_appointment',
        payload: { appointmentId: before.id, input: input.data, leadName: before.lead.name, label },
        summary: [
          `🏁 Marcar como *realizada* la cita de ${bold(before.lead.name ?? 'el cliente')} del ${label}${where}`,
          ...(input.data.notes ? [`• Nota: «${input.data.notes}»`] : []),
        ],
      },
    }
  },
  async execute(ctx, p) {
    await completeAppointment(
      ctx.scope,
      String(p.appointmentId),
      appointmentCompleteSchema.parse(p.input),
    )
    return `✅ Cita de ${p.leadName ?? 'el cliente'} del ${p.label}: realizada`
  },
}

export const noShowAppointmentAction: ActionDef = {
  kind: 'no_show_appointment',
  description:
    'Marcar que el cliente NO ASISTIÓ a una cita que ya pasó (del cliente: L1… o lead_name/lead_phone; o A1…).',
  params: '{"appointment": null, "lead": "L1", "lead_name": null}',
  async prepare(ctx, params) {
    const found = await findAppointment(ctx, 'no_show_appointment', params, RECENT)
    if (!found.ok) return found.prepared
    const before = await getAppointment(ctx.scope, found.value.id)
    if (new Date(before.scheduledAt).getTime() > ctx.now.getTime()) {
      return refuse(
        `La cita de ${bold(before.lead.name ?? 'el cliente')} es el ${slotLabel(new Date(before.scheduledAt), ctx.timezone)}: todavía no ha pasado.`,
        'conflict',
      )
    }
    await dryRun(ctx.scope, (s) => noShowAppointment(s, before.id))
    const label = slotLabel(new Date(before.scheduledAt), ctx.timezone)
    return {
      ok: true,
      op: {
        kind: 'no_show_appointment',
        payload: { appointmentId: before.id, leadName: before.lead.name, label },
        summary: [
          `🚫 Marcar que ${bold(before.lead.name ?? 'el cliente')} *no asistió* a la cita del ${label}${before.property ? ` · ${bold(before.property.title)}` : ''}`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    await noShowAppointment(ctx.scope, String(p.appointmentId))
    return `✅ Cita de ${p.leadName ?? 'el cliente'} del ${p.label}: no asistió`
  },
}
