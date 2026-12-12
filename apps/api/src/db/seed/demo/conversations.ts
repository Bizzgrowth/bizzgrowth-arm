import { conversations, messages } from '../../schema'
import type { SeedCtx } from '../context'
import type { SeedProperty } from '../data'
import type { DemoLead } from './leads'
import { createRng, type Rng } from './rng'

const MIN = 60_000
const HOUR = 3_600_000

/** ¿Este lead tiene conversación? Azar propio por lead (no depende de la fecha de la corrida). */
export function hasConversation(t: { key: string }, lead: DemoLead): boolean {
  const r = createRng(`${t.key}:conv:${lead.index}`)
  const p = lead.source === 'whatsapp' ? 0.85 : lead.source === 'web' ? 0.4 : 0.3
  return r.chance(p)
}

const cop = (n: number) => `$${Math.round(n).toLocaleString('es-CO').replaceAll(',', '.')}`

interface Line {
  role: 'user' | 'assistant'
  advisor?: boolean
  content: string
  /** Minutos (o horas si `hours`) desde el mensaje anterior. */
  gap: number
  hours?: boolean
}

const typeLabel: Record<string, string> = {
  apartment: 'apartamento',
  house: 'casa',
  land: 'lote',
  office: 'oficina',
  commercial: 'local',
  warehouse: 'bodega',
}

function script(
  r: Rng,
  lead: DemoLead,
  p: SeedProperty,
  tenantName: string,
  advisor: string,
  escalated: boolean,
): Line[] {
  const rent = p.operationType === 'rent'
  const budget = (lead.preferences.budget_max as number | undefined) ?? p.price
  const kind = typeLabel[p.propertyType] ?? 'inmueble'
  const first = lead.name.split(' ')[0]
  const out: Line[] = [
    {
      role: 'user',
      gap: 0,
      content: r.pick([
        `Hola, vi un ${kind} en ${p.zone} y quiero más información`,
        `Buenas, busco ${rent ? 'arriendo' : 'comprar'} un ${kind} por ${p.zone}`,
        `Hola, ¿tienen ${kind} en ${rent ? 'arriendo' : 'venta'} en ${p.zone}?`,
      ]),
    },
    {
      role: 'assistant',
      gap: 1,
      content: `¡Hola ${first}! Soy el asistente de ${tenantName}. Con gusto te ayudo. ¿Qué presupuesto manejas y cuántas habitaciones necesitas?`,
    },
    {
      role: 'user',
      gap: 6,
      content: `Hasta ${cop(budget)}${rent ? ' mensuales' : ''}${p.bedrooms > 0 ? `, de ${p.bedrooms} habitaciones` : ''}`,
    },
    {
      role: 'assistant',
      gap: 1,
      content: `Tengo ${p.title}: ${cop(p.price)}${rent ? ' al mes' : ''}, ${p.area} m². ¿Te envío las fotos?`,
    },
  ]
  const s = lead.status
  if (s === 'new' && r.chance(0.5)) return out.slice(0, 2)
  if (s === 'new' || s === 'qualified') return out
  out.push(
    { role: 'user', gap: 25, content: 'Sí, por favor. ¿Se puede visitar esta semana?' },
    {
      role: 'assistant',
      gap: 1,
      content:
        'Claro. Tengo disponibilidad entre semana en la mañana o en la tarde. ¿Cuál prefieres?',
    },
  )
  if (escalated) {
    out.push(
      {
        role: 'user',
        gap: 8,
        content: 'Prefiero hablar directamente con un asesor, tengo varias dudas',
      },
      {
        role: 'assistant',
        gap: 1,
        content: 'Entendido, te paso con uno de nuestros asesores para que te contacte.',
      },
    )
    return out
  }
  if (s === 'contacted') return out
  out.push(
    { role: 'user', gap: 12, content: 'En la tarde me funciona mejor' },
    {
      role: 'assistant',
      advisor: true,
      hours: true,
      gap: 3,
      content: `Hola ${first}, soy ${advisor} de ${tenantName}. Te confirmo la visita y te acompaño en el recorrido.`,
    },
    { role: 'user', gap: 20, content: 'Perfecto, muchas gracias' },
  )
  if (s === 'negotiating' || s === 'won') {
    out.push(
      {
        role: 'user',
        hours: true,
        gap: 30,
        content:
          s === 'won'
            ? 'Me gustó mucho, quiero avanzar con el proceso'
            : 'Me gustó, ¿hay posibilidad de negociar el valor?',
      },
      {
        role: 'assistant',
        advisor: true,
        gap: 40,
        content:
          s === 'won'
            ? 'Excelente, te envío los documentos para firmar.'
            : 'Hablo con el propietario y te cuento hoy mismo.',
      },
    )
  }
  if (s === 'lost') {
    out.push({
      role: 'user',
      hours: true,
      gap: 50,
      content: r.pick([
        'Gracias, ya decidimos por otra opción',
        'Por ahora lo voy a pausar, muchas gracias',
      ]),
    })
  }
  return out
}

/** Conversaciones con mensajes (cliente, asistente y asesor) para parte de los leads demo. */
export async function seedDemoConversations(
  ctx: SeedCtx,
  plan: DemoLead[],
  refs: { agentId: string; adminId: string },
  escalatedLeads: ReadonlySet<number>,
): Promise<Map<number, string>> {
  const { tx, t, tenantId, base, id } = ctx
  const convIds = new Map<number, string>()
  const convRows: (typeof conversations.$inferInsert)[] = []
  const msgRows: (typeof messages.$inferInsert)[] = []
  const advisor = t.users.find((u) => u.role === 'agent')?.fullName ?? 'tu asesor'
  const pool = t.properties

  for (const lead of plan) {
    if (!hasConversation(t, lead)) continue
    const r = createRng(`${t.key}:msgs:${lead.index}`)
    const prop = pool[lead.propertyIndex]
    if (!prop) continue
    const cid = id(`demo:conv:${lead.index}`)
    convIds.set(lead.index, cid)
    const escalated = escalatedLeads.has(lead.index)
    let at = lead.createdAt.getTime() + r.int(2, 10) * MIN
    let lastAt = at
    const lines = script(r, lead, prop, t.name, advisor, escalated)
    for (const [j, line] of lines.entries()) {
      at += line.gap * (line.hours ? HOUR : MIN)
      if (at > base - MIN) break
      lastAt = at
      const bot = line.role === 'assistant' && !line.advisor
      msgRows.push({
        id: id(`demo:conv:${lead.index}:msg:${j}`),
        tenantId,
        conversationId: cid,
        role: line.role,
        content: line.content,
        whatsappMessageId: line.role === 'user' ? `seed-${t.key}-d${lead.index}-${j}` : null,
        tokensUsed: bot ? r.int(90, 220) : 0,
        senderUserId: line.advisor ? (lead.assignedTo ?? refs.agentId) : null,
        deliveryStatus: line.role === 'assistant' ? 'read' : null,
        createdAt: new Date(at),
      })
    }
    const closed = lead.status === 'won' || lead.status === 'lost'
    convRows.push({
      id: cid,
      tenantId,
      leadId: lead.id,
      status: escalated ? 'escalated' : closed ? 'closed' : 'active',
      botPaused: escalated,
      botPausedAt: escalated ? new Date(lastAt) : null,
      botPausedReason: escalated ? 'Cliente pidió hablar con un asesor' : null,
      startedAt: lead.createdAt,
      endedAt: closed ? new Date(lastAt) : null,
      createdAt: lead.createdAt,
      updatedAt: new Date(lastAt),
    })
  }
  for (let i = 0; i < convRows.length; i += 50) {
    await tx
      .insert(conversations)
      .values(convRows.slice(i, i + 50))
      .onConflictDoNothing()
  }
  for (let i = 0; i < msgRows.length; i += 100) {
    await tx
      .insert(messages)
      .values(msgRows.slice(i, i + 100))
      .onConflictDoNothing()
  }
  return convIds
}
