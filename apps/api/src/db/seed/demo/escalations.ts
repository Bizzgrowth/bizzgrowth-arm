import type {
  EscalationCategory,
  EscalationPriority,
  EscalationStatus,
} from '@inmobiliaria/contracts'
import { escalations } from '../../schema'
import { pad5, type SeedCtx } from '../context'
import { hasConversation } from './conversations'
import type { DemoLead } from './leads'
import { createRng } from './rng'

const DAY = 86_400_000
const HOUR = 3_600_000

/** Tickets ESC-00001..3 ya los usa el seed base. */
const FIRST_TICKET = 4

const STATUSES: EscalationStatus[] = [
  'open',
  'open',
  'open',
  'open',
  'in_progress',
  'in_progress',
  'in_progress',
  'resolved',
  'resolved',
  'resolved',
  'resolved',
  'closed',
  'closed',
  'closed',
]

const AUTO: [string, EscalationPriority, string][] = [
  ['user_request', 'normal', 'El cliente pidió hablar con un asesor.'],
  ['complaint', 'high', 'Reclamo por la demora en una respuesta.'],
  ['negotiation', 'high', 'El cliente quiere negociar el valor.'],
  ['frustration', 'critical', 'El cliente se muestra molesto con el Empleado IA.'],
  ['complex_question', 'normal', 'Pregunta sobre trámites que el Empleado IA no resuelve.'],
  ['timeout', 'normal', 'Sin respuesta del cliente tras la visita.'],
  ['closing', 'high', 'Listo para cerrar: necesita atención del asesor.'],
  ['unanswered', 'normal', 'Consulta sin respuesta del Empleado IA.'],
]

const MANUAL: [EscalationCategory, EscalationPriority, string][] = [
  ['plomeria', 'high', 'Fuga en el baño principal.'],
  ['electricidad', 'critical', 'Corto circuito en el tablero.'],
  ['cerrajeria', 'normal', 'Cambio de guardas de la puerta de entrada.'],
  ['fumigacion', 'normal', 'Plagas en la cocina.'],
  ['electrodomesticos', 'normal', 'La nevera no enfría.'],
  ['estructura', 'high', 'Humedad y grietas en el techo.'],
]

const REPORTERS = ['Inquilino del apartamento', 'Vecino de la unidad', 'Arrendatario actual']

export interface DemoEscalationPlan {
  /** Leads con conversación que quedan escalados (conversación pausada). */
  escalatedLeads: Set<number>
}

/** Leads que se escalan a humano y siguen abiertos/en gestión: su conversación queda pausada. */
export function planDemoEscalations(ctx: SeedCtx, plan: DemoLead[]): DemoEscalationPlan {
  const escalatedLeads = new Set<number>()
  for (const [k, lead] of pickAutomatic(ctx, plan).slice(0, AUTO.length).entries()) {
    if (isActive(STATUSES[k])) escalatedLeads.add(lead.index)
  }
  return { escalatedLeads }
}

const isActive = (s: EscalationStatus | undefined) => s === 'open' || s === 'in_progress'

function pickAutomatic(ctx: SeedCtx, plan: DemoLead[]): DemoLead[] {
  const r = createRng(`${ctx.t.key}:esc-leads`)
  const eligible = plan.filter(
    (l) =>
      l.status !== 'new' && hasConversation(ctx.t, l) && l.createdAt.getTime() < ctx.base - 3 * DAY,
  )
  // Mezcla determinista (Fisher-Yates con azar sembrado).
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = r.int(0, i)
    const tmp = eligible[i] as DemoLead
    eligible[i] = eligible[j] as DemoLead
    eligible[j] = tmp
  }
  return eligible
}

export async function seedDemoEscalations(
  ctx: SeedCtx,
  plan: DemoLead[],
  refs: {
    agentId: string
    adminId: string
    ownerIds: string[]
    propertyIds: string[]
    convIds: Map<number, string>
  },
) {
  const { tx, t, tenantId, base, id } = ctx
  const r = createRng(`${t.key}:escalations`)
  const leadsPicked = pickAutomatic(ctx, plan)
  const rows: (typeof escalations.$inferInsert)[] = []

  const common = (k: number, createdAt: number) => {
    const status = STATUSES[k] ?? 'open'
    const owner = refs.adminId
    const assignedAt = status === 'open' ? null : new Date(createdAt + r.int(1, 6) * HOUR)
    const doneAt = new Date(Math.min(base - HOUR, createdAt + r.int(1, 5) * DAY))
    const resolved = status === 'resolved' || status === 'closed'
    const history: { at: string; action: string; by: string | null; by_name: string }[] = [
      {
        at: new Date(createdAt).toISOString(),
        action: 'created',
        by: null,
        by_name: 'Empleado IA',
      },
    ]
    if (assignedAt)
      history.push({
        at: assignedAt.toISOString(),
        action: 'assigned',
        by: owner,
        by_name: 'Administración',
      })
    if (resolved)
      history.push({
        at: doneAt.toISOString(),
        action: status,
        by: owner,
        by_name: 'Administración',
      })
    return {
      id: id(`demo:escalation:${k}`),
      tenantId,
      ticketNumber: `ESC-${pad5(FIRST_TICKET + k)}`,
      status,
      assignedTo: status === 'open' ? null : r.chance(0.7) ? refs.agentId : refs.adminId,
      assignedAt,
      resolvedAt: resolved ? doneAt : null,
      closedAt: status === 'closed' ? new Date(doneAt.getTime() + DAY) : null,
      resolutionNotes: resolved
        ? r.pick([
            'Atendido con el asesor.',
            'Se coordinó con el propietario.',
            'Resuelto por teléfono.',
          ])
        : null,
      history,
      createdAt: new Date(createdAt),
      updatedAt: new Date(resolved ? doneAt : (assignedAt ?? createdAt)),
    }
  }

  for (const [k, [reason, priority, detail]] of AUTO.entries()) {
    const lead = leadsPicked[k]
    if (!lead) continue
    const createdAt = Math.min(base - HOUR, lead.createdAt.getTime() + r.int(1, 3) * DAY)
    rows.push({
      ...common(k, createdAt),
      leadId: lead.id,
      conversationId: refs.convIds.get(lead.index) ?? null,
      propertyId: refs.propertyIds[lead.propertyIndex] ?? null,
      reason,
      reasonDetail: detail,
      priority,
      origin: 'automatic',
      reporterName: lead.name,
    })
  }
  for (const [m, [category, priority, detail]] of MANUAL.entries()) {
    const k = AUTO.length + m
    const pIndex = r.int(0, Math.min(14, refs.propertyIds.length - 1))
    const prop = t.properties[pIndex]
    rows.push({
      ...common(k, base - r.int(2, 80) * DAY),
      propertyId: refs.propertyIds[pIndex] ?? null,
      providerId: refs.ownerIds[(prop?.ownerIndex ?? 0) % refs.ownerIds.length] ?? null,
      reason: 'mantenimiento',
      reasonDetail: detail,
      problemCategory: category,
      priority,
      origin: 'manual',
      reporterName: r.pick(REPORTERS),
    })
  }
  for (const row of rows) await tx.insert(escalations).values(row).onConflictDoNothing()
}
