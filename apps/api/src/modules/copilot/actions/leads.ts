import {
  LEAD_STATUS_LABELS,
  type LeadStatus,
  leadNoteInputSchema,
  leadStatusMoveSchema,
  leadUpdateSchema,
} from '@inmobiliaria/contracts'
import { addNote } from '../../leads/notes'
import { getLead, moveLeadStatus, updateLead } from '../../leads/service'
import { bold } from '../format'
import { dryRun } from './dry-run'
import { leadStatusKey } from './leads-list'
import { advisorOf, findLead } from './lookup'
import { type ActionDef, refuse, str } from './types'

/*
 * LEADS (clientes) desde el copiloto con los MISMOS servicios del panel: estado
 * (`moveLeadStatus`, el del kanban: cualquier estado a cualquier otro, como en el panel), asesor
 * (`updateLead` con `assignedTo`; asesor = administrador o agente ACTIVO, la validación del panel)
 * y nota del equipo (`addNote`: la firma el usuario del equipo vinculado, la RLS lo exige →
 * `needsUser`). El cliente se resuelve en el servidor (L1… o nombre/celular, lookup.ts).
 */

const label = (s: string) => LEAD_STATUS_LABELS[s as LeadStatus] ?? s
const STATUS_KEYS = Object.keys(LEAD_STATUS_LABELS).join(', ')

export const setLeadStatus: ActionDef = {
  kind: 'set_lead_status',
  description: `Cambiar el estado de un cliente (L1… o lead_name/lead_phone) en el embudo. status = una clave: ${STATUS_KEYS}.`,
  params: '{"lead": "L1", "lead_name": null, "status": "interested"}',
  async prepare(ctx, params) {
    const lead = await findLead(ctx, 'set_lead_status', params)
    if (!lead.ok) return lead.prepared
    // el contexto muestra los estados en español; la IA puede devolver la clave o el nombre.
    const input = leadStatusMoveSchema.safeParse({
      status: leadStatusKey(params.status) ?? params.status,
    })
    if (!input.success) {
      return refuse(
        `¿A qué estado? Puede ser: ${Object.values(LEAD_STATUS_LABELS).join(', ')}.`,
        'validation',
      )
    }
    const before = await getLead(ctx.scope, lead.value.id)
    const name = before.name ?? 'el cliente'
    if (before.status === input.data.status) {
      return refuse(`${name} ya está en «${label(before.status)}»: no hay nada que cambiar.`)
    }
    return {
      ok: true,
      op: {
        kind: 'set_lead_status',
        payload: { leadId: before.id, status: input.data.status, leadName: before.name },
        summary: [
          `🏷️ Estado de ${bold(name)}: ${label(before.status)} → *${label(input.data.status)}*`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    const { status } = leadStatusMoveSchema.parse({ status: p.status })
    await moveLeadStatus(ctx.scope, String(p.leadId), status)
    return `✅ ${p.leadName ?? 'El cliente'} quedó en «${label(status)}»`
  },
}

export const assignLead: ActionDef = {
  kind: 'assign_lead',
  description:
    'Asignar o reasignar el asesor (U1…) de un cliente (L1… o lead_name/lead_phone); advisor null + unassign=true = dejarlo sin asesor.',
  params: '{"lead": "L1", "lead_name": null, "advisor": "U1", "unassign": false}',
  async prepare(ctx, params) {
    const lead = await findLead(ctx, 'assign_lead', params)
    if (!lead.ok) return lead.prepared
    const advisor = advisorOf(ctx, params.advisor)
    if (advisor === false) return refuse('¿A quién del equipo? No lo encontré.', 'not_found')
    if (!advisor && params.unassign !== true) return refuse('¿A quién del equipo se lo asigno?')
    const input = leadUpdateSchema.safeParse({ assignedTo: advisor ? advisor.id : null })
    if (!input.success) return refuse('Ese asesor no es válido.')
    const before = await getLead(ctx.scope, lead.value.id)
    if ((before.assignedUser?.id ?? null) === (advisor ? advisor.id : null)) {
      return refuse(`${before.name ?? 'El cliente'} ya tiene ese asesor: no hay nada que cambiar.`)
    }
    // Mismo servicio en seco: asesor administrador o agente ACTIVO (la regla del panel).
    await dryRun(ctx.scope, (s) => updateLead(s, before.id, input.data))
    const to = advisor ? advisor.name : '(sin asesor)'
    return {
      ok: true,
      op: {
        kind: 'assign_lead',
        payload: { leadId: before.id, input: input.data, leadName: before.name, to },
        summary: [
          `👤 Asesor de ${bold(before.name ?? 'el cliente')}: ${before.assignedUser?.fullName ?? '(sin asesor)'} → ${bold(to)}`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    await updateLead(ctx.scope, String(p.leadId), leadUpdateSchema.parse(p.input))
    return `✅ Asesor de ${p.leadName ?? 'el cliente'}: ${p.to}`
  },
}

export const addLeadNote: ActionDef = {
  kind: 'add_lead_note',
  needsUser: true,
  description:
    'Agregar una nota interna del equipo a un cliente (L1… o lead_name/lead_phone), firmada por quien escribe. No sale al cliente.',
  params: '{"lead": "L1", "lead_name": null, "text": "Prefiere visitas en la tarde"}',
  async prepare(ctx, params) {
    const lead = await findLead(ctx, 'add_lead_note', params)
    if (!lead.ok) return lead.prepared
    const input = leadNoteInputSchema.safeParse({ body: str(params.text, 2100) })
    if (!input.success) {
      return refuse(
        !str(params.text)
          ? '¿Qué nota le dejo?'
          : `No puedo guardar esa nota: ${input.error.issues[0]?.message ?? 'no es válida'}`,
      )
    }
    return {
      ok: true,
      op: {
        kind: 'add_lead_note',
        payload: { leadId: lead.value.id, input: input.data, leadName: lead.value.name },
        summary: [
          `📝 Nota para ${bold(lead.value.name ?? 'el cliente')} (firmada por ${ctx.scope.teamUser?.name ?? ctx.member.name}):`,
          `«${input.data.body}»`,
        ],
      },
    }
  },
  async execute(ctx, p) {
    await addNote(ctx.scope, String(p.leadId), leadNoteInputSchema.parse(p.input))
    return `✅ Nota guardada en ${p.leadName ?? 'el cliente'}`
  },
}
