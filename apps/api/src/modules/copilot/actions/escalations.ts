import { escalationReasonText } from '@inmobiliaria/contracts'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { escalations } from '../../../db/schema'
import { assignEscalation, resolveEscalation } from '../../escalations/service/workflow'
import { bold } from '../format'
import { choose, type Found, findLead } from './lookup'
import { type ActionCtx, type ActionDef, refuse, str } from './types'

/*
 * ESCALACIONES desde el copiloto con los MISMOS servicios del panel (asignar, resolver o
 * descartar «no era necesaria»). Exigen una persona vinculada a un usuario ACTIVO del equipo: las
 * reglas de cada servicio (quién reasigna, quién resuelve) usan su rol.
 * la escalación también se encuentra por el CLIENTE («cierra la escalación de Laura»): sus
 * escalaciones abiertas; si tiene varias, se elige por número (como clientes y citas, lookup.ts).
 */

const OPEN = ['open', 'in_progress']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface EscHit {
  id: string
  ticket: string | null
  reason: string
}

const cols = { id: escalations.id, ticket: escalations.ticketNumber, reason: escalations.reason }

async function byId(ctx: ActionCtx, id: string): Promise<EscHit | null> {
  const [row] = await ctx.scope.db.read((tx) =>
    tx
      .select(cols)
      .from(escalations)
      .where(and(eq(escalations.id, id), inArray(escalations.status, OPEN))),
  )
  return row ?? null
}

/** E1… → `escalation_id` (opción elegida) → las escalaciones ABIERTAS del cliente. */
async function escalationOf(
  ctx: ActionCtx,
  action: string,
  params: Record<string, unknown>,
): Promise<Found<EscHit>> {
  const notFound = {
    ok: false as const,
    prepared: refuse('¿Cuál escalación? No la encontré entre las abiertas.', 'not_found'),
  }
  const ref = typeof params.escalation === 'string' ? ctx.refs.E.get(params.escalation) : undefined
  const chosen =
    typeof params.escalation_id === 'string' && UUID.test(params.escalation_id)
      ? params.escalation_id
      : undefined
  if (ref || chosen) {
    const hit = await byId(ctx, String(chosen ?? ref))
    return hit ? { ok: true, value: hit } : notFound
  }
  if (!params.lead && !params.lead_name && !params.lead_phone && !params.lead_id) return notFound
  const lead = await findLead(ctx, action, params)
  if (!lead.ok) return lead
  const rows = await ctx.scope.db.read((tx) =>
    tx
      .select(cols)
      .from(escalations)
      .where(and(eq(escalations.leadId, lead.value.id), inArray(escalations.status, OPEN)))
      .orderBy(desc(escalations.createdAt))
      .limit(9),
  )
  if (rows.length === 1 && rows[0]) return { ok: true, value: rows[0] }
  if (!rows.length) {
    return {
      ok: false,
      prepared: refuse(
        `${bold(lead.value.name ?? 'Ese cliente')} no tiene escalaciones abiertas.`,
        'not_found',
      ),
    }
  }
  return {
    ok: false,
    prepared: choose(
      action,
      { ...params, lead_id: lead.value.id },
      'escalation_id',
      'escalaciones abiertas',
      rows,
      (r) => `${r.ticket ?? 'Escalación'} · ${escalationReasonText(r.reason)}`,
    ),
  }
}

export const assignEscalationAction: ActionDef = {
  kind: 'assign_escalation',
  needsUser: true,
  description:
    'Asignar una escalación abierta (E1…; o la del cliente: L1… o lead_name) a alguien del equipo (U1…).',
  params: '{"escalation": "E1", "lead": null, "lead_name": null, "user": "U1"}',
  async prepare(ctx, params) {
    const esc = await escalationOf(ctx, 'assign_escalation', params)
    if (!esc.ok) return esc.prepared
    const user = typeof params.user === 'string' ? ctx.refs.U.get(params.user) : undefined
    if (!user) return refuse('¿A quién del equipo se la asigno?', 'not_found')
    const { id, ticket } = esc.value
    return {
      ok: true,
      op: {
        kind: 'assign_escalation',
        payload: { escalationId: id, ticket, userId: user.id, userName: user.name },
        summary: [`📌 Asignar la escalación ${ticket ?? ''} a ${bold(user.name)}`],
      },
    }
  },
  async execute(ctx, p) {
    await assignEscalation(ctx.scope, String(p.escalationId), { userId: String(p.userId) })
    return `✅ Escalación ${p.ticket ?? ''} asignada a ${p.userName}`
  },
}

export const resolveEscalationAction: ActionDef = {
  kind: 'resolve_escalation',
  needsUser: true,
  description:
    'Resolver (cerrar) o descartar una escalación («no era necesaria») (E1…; o la del cliente: L1… o lead_name), con nota opcional; reactivate = encender el Empleado IA en ese chat.',
  params:
    '{"escalation": "E1", "lead": null, "lead_name": null, "note": "opcional", "reactivate": false}',
  async prepare(ctx, params) {
    const esc = await escalationOf(ctx, 'resolve_escalation', params)
    if (!esc.ok) return esc.prepared
    const { id, ticket } = esc.value
    const note = str(params.note, 1000)
    const reactivate = params.reactivate === true
    return {
      ok: true,
      op: {
        kind: 'resolve_escalation',
        payload: { escalationId: id, ticket, note, reactivate },
        summary: [
          `✔️ Resolver la escalación ${ticket ?? ''}${note ? `: «${note}»` : ''}`,
          ...(reactivate ? ['• y encender el Empleado IA en ese chat'] : []),
        ],
      },
    }
  },
  async execute(ctx, p) {
    await resolveEscalation(ctx.scope, String(p.escalationId), {
      resolutionNotes: p.note ? String(p.note) : undefined,
      unpauseBot: p.reactivate === true,
    })
    return `✅ Escalación ${p.ticket ?? ''} resuelta`
  },
}
