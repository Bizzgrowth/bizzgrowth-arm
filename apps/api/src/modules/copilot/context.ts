import {
  APPOINTMENT_STATUS_LABELS,
  type AppointmentStatus,
  ESCALATION_PRIORITY_LABELS,
  ESCALATION_STATUS_LABELS,
  type EscalationPriority,
  type EscalationStatus,
  LEAD_STATUS_LABELS,
  type LeadStatus,
  maskPhone,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  appointments,
  conversations,
  escalations,
  leads,
  owners,
  properties,
  users,
} from '../../db/schema'
import { notTeamLead } from '../leads/review-sql'

/*
 * contexto que recibe la IA del copiloto, SOLO de la inmobiliaria del canal (se lee dentro
 * de la transacción con su RLS) y con REFERENCIAS CORTAS en lugar de ids: P1… apartamentos, L1…
 * clientes/chats (teléfono enmascarado), E1… escalaciones abiertas, U1… equipo, O1… propietarios
 * (solo para quien puede hacer cambios: datos personales, Ley 1581), A1… citas abiertas próximas
 *. Topes para no inflar el prompt. los estados de clientes, citas y escalaciones van en
 * español (la IA los repetía en inglés: «qualified», «scheduled»); los de los apartamentos siguen
 * con su clave porque son los valores que se usan para cambiarlos (edit_property). La IA devuelve referencias; aquí se traducen de vuelta
 * (`CopilotRefs`): NUNCA se acepta un id crudo de la IA.
 */

export const COPILOT_CONTEXT_LIMITS = {
  properties: 80,
  leads: 40,
  /**
   * Recientes + los de escalaciones y citas: tope TOTAL que se recorta aquí (auditoría M5;
   * el servicio de IA acepta hasta 100, `copilot_schemas.py`, con margen).
   */
  leadsTotal: 60,
  appointments: 30,
  escalations: 30,
  team: 40,
  owners: 100,
} as const

export interface LeadRef {
  leadId: string
  conversationId: string | null
  name: string | null
}

export interface CopilotRefs {
  P: Map<string, string>
  L: Map<string, LeadRef>
  E: Map<string, string>
  U: Map<string, { id: string; name: string }>
  O: Map<string, { id: string; name: string }>
  /** citas abiertas próximas (agendada, confirmada, pendiente de aprobación, escalada). */
  A: Map<string, string>
}

/** Estados de una cita que todavía se pueden mover, cancelar o confirmar. */
export const OPEN_APPOINTMENT_STATUSES = [
  'scheduled',
  'confirmed',
  'pending_approval',
  'escalated',
] as const

export interface CopilotContext {
  refs: CopilotRefs
  properties: Record<string, unknown>[]
  leads: Record<string, unknown>[]
  appointments: Record<string, unknown>[]
  escalations: Record<string, unknown>[]
  team: Record<string, unknown>[]
  owners: Record<string, unknown>[]
}

const num = (v: string | null) => (v === null ? null : Number(v))
const local = (d: Date | null, tz: string) =>
  d ? d.toLocaleString('es-CO', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }) : null

export async function buildContext(
  tx: Tx,
  a: { timezone: string; withOwners: boolean; now: Date },
): Promise<CopilotContext> {
  const L = COPILOT_CONTEXT_LIMITS
  const props = await tx
    .select()
    .from(properties)
    .orderBy(desc(properties.updatedAt))
    .limit(L.properties)
  const P = new Map(props.map((p, i) => [`P${i + 1}`, p.id]))
  const pRef = new Map(props.map((p, i) => [p.id, `P${i + 1}`]))

  const team = await tx
    .select({ id: users.id, name: users.fullName, role: users.role })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(users.fullName))
    .limit(L.team)
  const U = new Map(team.map((u, i) => [`U${i + 1}`, { id: u.id, name: u.name }]))
  const userName = new Map(team.map((u) => [u.id, u.name]))

  const esc = await tx
    .select()
    .from(escalations)
    .where(inArray(escalations.status, ['open', 'in_progress']))
    .orderBy(desc(escalations.createdAt))
    .limit(L.escalations)

  const appts = await tx
    .select()
    .from(appointments)
    .where(
      and(
        gte(appointments.scheduledAt, a.now),
        inArray(appointments.status, [...OPEN_APPOINTMENT_STATUSES]),
      ),
    )
    .orderBy(asc(appointments.scheduledAt))
    .limit(L.appointments)

  const A = new Map(appts.map((x, i) => [`A${i + 1}`, x.id]))

  // Chats recientes + los de escalaciones abiertas y los de las citas próximas (con tope).
  // una persona del equipo que le escribió a la línea no es un cliente reciente.
  const recent = await tx
    .select()
    .from(leads)
    .where(notTeamLead)
    .orderBy(desc(leads.lastContactAt))
    .limit(L.leads)
  const extraIds = [
    ...new Set(
      [...esc.map((e) => e.leadId), ...appts.map((x) => x.leadId)].filter(
        (id): id is string => !!id,
      ),
    ),
  ]
  const extra = extraIds.length
    ? await tx.select().from(leads).where(inArray(leads.id, extraIds))
    : []
  const leadRows = [...new Map([...recent, ...extra].map((l) => [l.id, l])).values()].slice(
    0,
    L.leadsTotal,
  )
  const convs = leadRows.length
    ? await tx
        .select()
        .from(conversations)
        .where(
          inArray(
            conversations.leadId,
            leadRows.map((l) => l.id),
          ),
        )
        .orderBy(desc(conversations.updatedAt))
    : []
  const convOf = new Map<string, (typeof convs)[number]>()
  for (const c of convs)
    if (c.leadId && !convOf.has(c.leadId) && !c.deletedAt) convOf.set(c.leadId, c)
  const Lmap = new Map<string, LeadRef>()
  const lRef = new Map<string, string>()
  const leadsOut = leadRows.map((l, i) => {
    const ref = `L${i + 1}`
    const c = convOf.get(l.id)
    Lmap.set(ref, { leadId: l.id, conversationId: c?.id ?? null, name: l.name })
    lRef.set(l.id, ref)
    return {
      ref,
      name: l.name,
      phone: l.phone ? maskPhone(l.phone) : null,
      status: LEAD_STATUS_LABELS[l.status as LeadStatus] ?? l.status,
      advisor: l.assignedTo ? (userName.get(l.assignedTo) ?? 'otra persona') : null,
      last_contact: local(l.lastContactAt, a.timezone),
      chat: c
        ? {
            ai_paused: c.botPaused,
            paused_reason: c.botPausedReason,
            taken_by: c.takenBy ? (userName.get(c.takenBy) ?? 'otra persona') : null,
            last_client_message: local(c.lastInboundAt, a.timezone),
          }
        : null,
    }
  })

  const E = new Map(esc.map((e, i) => [`E${i + 1}`, e.id]))
  const escOut = esc.map((e, i) => ({
    ref: `E${i + 1}`,
    ticket: e.ticketNumber,
    lead: e.leadId ? (lRef.get(e.leadId) ?? null) : null,
    reason: e.reason,
    detail: e.reasonDetail?.slice(0, 200) ?? null,
    status: ESCALATION_STATUS_LABELS[e.status as EscalationStatus] ?? e.status,
    priority: ESCALATION_PRIORITY_LABELS[e.priority as EscalationPriority] ?? e.priority,
    assigned_to: e.assignedTo ? (userName.get(e.assignedTo) ?? 'otra persona') : null,
    since: local(e.createdAt, a.timezone),
  }))

  const ownerRows = a.withOwners
    ? await tx.select().from(owners).orderBy(asc(owners.name)).limit(L.owners)
    : []
  const O = new Map(ownerRows.map((o, i) => [`O${i + 1}`, { id: o.id, name: o.name }]))
  const oRef = new Map(ownerRows.map((o, i) => [o.id, `O${i + 1}`]))

  return {
    refs: { P, L: Lmap, E, U, O, A },
    properties: props.map((p) => ({
      ref: pRef.get(p.id),
      code: p.propertyCode,
      title: p.title,
      type: p.propertyType,
      operation: p.operationType,
      status: p.status,
      price: num(p.price),
      rent_price: num(p.rentPrice),
      bedrooms: p.bedrooms,
      bathrooms: num(p.bathrooms),
      total_area: num(p.totalArea),
      city: p.city,
      zone: p.zone,
      photos: p.images.length,
      ...(a.withOwners ? { owner: p.ownerId ? (oRef.get(p.ownerId) ?? 'sí') : null } : {}),
    })),
    leads: leadsOut,
    appointments: appts.map((x, i) => ({
      ref: `A${i + 1}`,
      when: local(x.scheduledAt, a.timezone),
      status: APPOINTMENT_STATUS_LABELS[x.status as AppointmentStatus] ?? x.status,
      property: x.propertyId ? (pRef.get(x.propertyId) ?? null) : null,
      lead: lRef.get(x.leadId) ?? null,
      advisor: x.assignedTo ? (userName.get(x.assignedTo) ?? 'otra persona') : null,
    })),
    escalations: escOut,
    team: team.map((u, i) => ({ ref: `U${i + 1}`, name: u.name, role: u.role })),
    owners: ownerRows.map((o, i) => ({
      ref: `O${i + 1}`,
      name: o.name,
      phone: maskPhone(o.phone),
    })),
  }
}
