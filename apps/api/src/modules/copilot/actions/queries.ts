import {
  appointmentListQuerySchema,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  type LeadSource,
  type LeadStatus,
  maskPhone,
} from '@inmobiliaria/contracts'
import { listAppointments } from '../../appointments/service'
import { localSlot, slotLabel } from '../../appointments/slot-time'
import { listNotes } from '../../leads/notes'
import { getLead } from '../../leads/service'
import { OPEN_APPOINTMENT_STATUSES } from '../context'
import { dayLabel } from '../dates'
import { bold } from '../format'
import { apptLine, refusal } from './appointments-query'
import { findLead } from './lookup'
import type { QueryDef } from './types'

/*
 * CONSULTA de la ficha de un cliente (sin SÍ): lee con los MISMOS servicios del panel
 * (`getLead`, `listAppointments`, `listNotes`) y la RLS de la inmobiliaria. El texto lo arma el
 * servidor. Las notas del equipo se muestran a la persona pero NO quedan en la bitácora del chat:
 * el Empleado IA no las lee (contrato de lead-notes). La de citas vive en appointments-query.ts.
 */

const MAX_NOTES = 5

export const leadDetailsQuery: QueryDef = {
  kind: 'lead_details',
  level: 'query',
  description:
    'Ver la ficha de un cliente (L1… o lead_name/lead_phone): estado, asesor, último contacto, próximas citas y las notas del equipo.',
  params: '{"lead": "L1", "lead_name": null, "lead_phone": null}',
  async run(ctx, params) {
    const found = await findLead(ctx, 'lead_details', params)
    if (!found.ok) return refusal(found.prepared)
    const l = await getLead(ctx.scope, found.value.id)
    const upcoming = await listAppointments(
      ctx.scope,
      appointmentListQuerySchema.parse({
        leadId: l.id,
        dateFrom: ctx.now.toISOString(),
        status: [...OPEN_APPOINTMENT_STATUSES],
        pageSize: 5,
      }),
    )
    const notes = (await listNotes(ctx.scope, l.id)).slice(0, MAX_NOTES)
    const last = l.lastContactAt
      ? slotLabel(new Date(l.lastContactAt), ctx.timezone)
      : '(sin contacto)'
    const head = [
      `👤 ${bold(l.name ?? 'Sin nombre')}${l.phone ? ` (${maskPhone(l.phone)})` : ''}`,
      `• Estado: ${LEAD_STATUS_LABELS[l.status as LeadStatus] ?? l.status}`,
      `• Asesor: ${l.assignedUser?.fullName ?? '(sin asesor)'}`,
      `• Último contacto: ${last}`,
      `• Origen: ${LEAD_SOURCE_LABELS[l.source as LeadSource] ?? l.source}`,
      `• Próximas citas: ${upcoming.items.length ? '' : '(ninguna)'}`,
      ...upcoming.items.map((a) => `  ${apptLine(ctx, a)}`),
    ]
    const noteLines = notes.length
      ? [
          '• Notas del equipo:',
          ...notes.map(
            (n) =>
              `  – ${dayLabel(localSlot(new Date(n.createdAt), ctx.timezone).ymd, ctx.timezone)} ${n.authorName}: ${n.body.length > 300 ? `${n.body.slice(0, 300)}…` : n.body}`,
          ),
        ]
      : ['• Notas del equipo: (ninguna)']
    return {
      ok: true,
      text: [...head, ...noteLines].join('\n'),
      // Las notas son internas: no quedan en la bitácora que lee la IA.
      log: [...head, `• Notas del equipo: ${notes.length} (no quedan en este historial)`].join(
        '\n',
      ),
    }
  },
}
