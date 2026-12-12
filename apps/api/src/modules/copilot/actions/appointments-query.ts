import {
  APPOINTMENT_STATUS_LABELS,
  type AppointmentItem,
  type AppointmentStatus,
  appointmentListQuerySchema,
} from '@inmobiliaria/contracts'
import { listAppointments } from '../../appointments/service'
import { addDaysYmd, slotLabel, zonedDate } from '../../appointments/slot-time'
import { OPEN_APPOINTMENT_STATUSES } from '../context'
import { spanLabel } from '../dates'
import { bold } from '../format'
import { resolvePeriod } from '../period'
import { advisorOf, findLead } from './lookup'
import type { ActionCtx, Prepared, QueryDef, QueryResult } from './types'

/*
 * CONSULTA de citas (sin SÍ) con el MISMO servicio del panel (`listAppointments`) y la RLS
 * de la inmobiliaria. El texto lo arma el servidor.
 * «¿qué citas tenemos esta semana?» salía «No
 * hay citas del domingo» con citas existentes. Ahora: (1) periodos con nombre que calcula el
 * servidor (`period`); (2) from/to le ganan a `date` (la IA mandaba los dos y copiaba la fecha del
 * ejemplo); (3) un rango vacío nunca queda en un «no hay» seco: se muestran las próximas reales;
 * (4) fechas en español y sin referencias internas («A1 ·»).
 */

const MAX_APPOINTMENTS = 15

/** Negativa de una consulta (una consulta no guarda opciones: se pide el dato que falta). */
export function refusal(p: Prepared): QueryResult {
  if (p.ok) return { ok: false, reply: 'No lo encontré.', code: 'not_found' }
  const reply = p.choice
    ? p.reply.replace(
        /¿Cuál\? Respóndeme con el número\.$/,
        '¿Cuál? Dime su nombre completo o su celular.',
      )
    : p.reply
  return { ok: false, reply, code: p.code }
}

/** Línea de una cita, sin referencias internas. */
export function apptLine(ctx: ActionCtx, a: AppointmentItem) {
  return [
    `• ${slotLabel(new Date(a.scheduledAt), ctx.timezone)}`,
    `${bold(a.lead.name ?? 'Sin nombre')}`,
    ...(a.property ? [a.property.title] : []),
    ...(a.assignedUser ? [`con ${a.assignedUser.fullName}`] : []),
    APPOINTMENT_STATUS_LABELS[a.status as AppointmentStatus] ?? a.status,
  ].join(' · ')
}

/** Rango pedido (el cálculo único de `period.ts`, en modo «agenda»: lo que viene). */
export const rangeOf = (
  ctx: Pick<ActionCtx, 'now' | 'timezone'>,
  params: Record<string, unknown>,
) => resolvePeriod(ctx, params, 'agenda')

export const listAppointmentsQuery: QueryDef = {
  kind: 'list_appointments',
  level: 'query',
  description:
    'Consultar citas. Periodo con nombre en period (hoy=today, ayer=yesterday, mañana=tomorrow, this_week, last_week, next_week, this_month…; NO calcules fechas). Un día concreto = date AAAA-MM-DD; un rango = from/to. Filtros SOLO si los piden: cliente (L1… o lead_name), apartamento (P1…), asesor (U1…). Sin fecha: las próximas abiertas. all=true incluye canceladas y realizadas.',
  params:
    '{"period": null, "date": null, "from": null, "to": null, "lead": null, "lead_name": null, "property": null, "advisor": null, "all": false}',
  async run(ctx, params) {
    let leadId: string | undefined
    let who = ''
    if (params.lead || params.lead_name || params.lead_phone) {
      const lead = await findLead(ctx, 'list_appointments', params)
      if (!lead.ok) return refusal(lead.prepared)
      leadId = lead.value.id
      who = ` de ${lead.value.name ?? 'ese cliente'}`
    }
    const propertyId =
      typeof params.property === 'string' ? ctx.refs.P.get(params.property) : undefined
    if (params.property && !propertyId) {
      return { ok: false, reply: '¿Cuál apartamento? No lo encontré.', code: 'not_found' }
    }
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false) {
      return { ok: false, reply: '¿Quién del equipo? No lo encontré.', code: 'not_found' }
    }
    const range = rangeOf(ctx, params)
    if (range === 'bad') {
      return { ok: false, reply: 'No entendí la fecha. ¿Qué día?', code: 'validation' }
    }
    const filters = {
      pageSize: MAX_APPOINTMENTS,
      sort: 'scheduledAt',
      order: 'asc',
      leadId,
      propertyId,
      ...(advisor ? { assignedTo: advisor.id } : {}),
    }
    const q = appointmentListQuerySchema.safeParse({
      ...filters,
      ...(range
        ? {
            dateFrom: zonedDate(range.from, 0, ctx.timezone).toISOString(),
            dateTo: new Date(
              zonedDate(addDaysYmd(range.to, 1), 0, ctx.timezone).getTime() - 1,
            ).toISOString(),
          }
        : { dateFrom: ctx.now.toISOString() }),
      ...(params.all === true || range ? {} : { status: [...OPEN_APPOINTMENT_STATUSES] }),
    })
    if (!q.success) return { ok: false, reply: 'No entendí qué citas buscar.', code: 'validation' }
    const page = await listAppointments(ctx.scope, q.data)
    const when = range ? ` ${spanLabel(range.from, range.to, ctx.timezone)}` : ' próximas'
    if (!page.items.length) {
      // Nunca un «no hay» sin contexto: con un rango vacío, las próximas abiertas reales.
      const next = range
        ? await listAppointments(
            ctx.scope,
            appointmentListQuerySchema.parse({
              ...filters,
              pageSize: 5,
              dateFrom: ctx.now.toISOString(),
              status: [...OPEN_APPOINTMENT_STATUSES],
            }),
          )
        : null
      const tail = next?.items.length
        ? ['Las próximas:', ...next.items.map((a) => apptLine(ctx, a))]
        : range
          ? ['Tampoco hay citas próximas agendadas.']
          : []
      return { ok: true, text: [`No hay citas${who}${when}.`, ...tail].join('\n') }
    }
    const more =
      page.total > page.items.length
        ? `\n(y ${page.total - page.items.length} más: míralas en la plataforma)`
        : ''
    const text = [`📅 Citas${who}${when}:`, ...page.items.map((a) => apptLine(ctx, a))].join('\n')
    return { ok: true, text: text + more }
  },
}
