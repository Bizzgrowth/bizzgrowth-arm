import type {
  LeadHandledBy,
  LeadHandler,
  LeadHandlerPerson,
  LeadStatusChange,
  LeadStatusChangeSource,
} from '@inmobiliaria/contracts'
import { desc, eq, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, messages, users } from '../../db/schema'

/*
 * «Atendido por» y «quién cambió el estado» (contracts/lead-activity.ts). Piezas SQL sin
 * dependencias del resto del módulo (las usa el repositorio del listado y el detalle).
 *
 * El listado no lee mensajes: suma los contadores que la base mantiene en cada conversación
 * (trigger `messages → conversations`, migración 0381), con el índice por lead de las
 * conversaciones (pocas por lead). El detalle sí agrupa los mensajes salientes de las personas
 * (un solo lead) para nombrar a cada una.
 */

/** Suma de las conversaciones del lead (null si nadie le ha respondido). */
export const handledByExpr = sql<RawHandledBy | null>`(
  select case when s.ai + s.human = 0 then null else json_build_object(
    'ai', s.ai, 'human', s.human, 'last', s.last, 'humanId', u.id, 'humanName', u.full_name) end
  from (
    select coalesce(sum(c.ai_reply_count), 0)::int as ai,
      coalesce(sum(c.human_reply_count), 0)::int as human,
      (array_agg(c.last_reply_by order by c.last_reply_at desc nulls last))[1] as last,
      (array_agg(c.last_human_user_id order by c.last_reply_at desc nulls last)
        filter (where c.last_human_user_id is not null))[1] as human_id
    from ${conversations} c where c.lead_id = "leads"."id"
  ) s
  left join ${users} u on u.id = s.human_id)`

/** Nombre de quien hizo el último cambio de estado (con usuario). */
export const statusChangedByNameExpr = sql<string | null>`(
  select u.full_name from ${users} u where u.id = "leads"."status_changed_user_id")`

export interface RawHandledBy {
  ai: number
  human: number
  last: string | null
  humanId: string | null
  humanName: string | null
}

const kindOf = (ai: number, human: number): LeadHandler =>
  ai > 0 && human > 0 ? 'mixed' : ai > 0 ? 'ai' : 'human'

export function toHandledBy(raw: RawHandledBy | null): LeadHandledBy | null {
  if (!raw) return null
  const ai = Number(raw.ai ?? 0)
  const human = Number(raw.human ?? 0)
  if (ai + human === 0) return null
  return {
    kind: kindOf(ai, human),
    aiReplies: ai,
    humanReplies: human,
    last: raw.last === 'ai' || raw.last === 'human' ? raw.last : null,
    lastHuman: raw.humanId ? { id: raw.humanId, fullName: raw.humanName ?? '' } : null,
  }
}

const SOURCES: readonly LeadStatusChangeSource[] = ['staff', 'assistant', 'api', 'portal', 'system']

export function toStatusChange(r: {
  statusChangedAt: Date | null
  statusChangedSource: string | null
  statusChangedUserId: string | null
  statusChangedByName: string | null
}): LeadStatusChange | null {
  if (!r.statusChangedAt) return null
  const source = SOURCES.find((s) => s === r.statusChangedSource) ?? 'system'
  return {
    at: r.statusChangedAt.toISOString(),
    source,
    // El nombre solo cuando lo hizo una persona (o quien creó la API key).
    actor:
      (source === 'staff' || source === 'api') && r.statusChangedUserId
        ? { id: r.statusChangedUserId, fullName: r.statusChangedByName ?? '' }
        : null,
  }
}

/** Filtro «Atendido por» del listado y los conteos (semi-joins sobre los contadores). */
export function handledByFilter(kind: LeadHandler): SQL {
  const ai = sql`exists (select 1 from ${conversations} c
    where c.lead_id = "leads"."id" and c.ai_reply_count > 0)`
  const human = sql`exists (select 1 from ${conversations} c
    where c.lead_id = "leads"."id" and c.human_reply_count > 0)`
  if (kind === 'ai') return sql`(${ai} and not ${human})`
  if (kind === 'human') return sql`(${human} and not ${ai})`
  return sql`(${ai} and ${human})`
}

/**
 * Personas del equipo que le respondieron (detalle de UN lead): salientes con usuario o escritos
 * desde la app del proveedor (`user` null), más respuestas primero.
 */
export async function handlersOf(tx: Tx, leadId: string): Promise<LeadHandlerPerson[]> {
  const rows = await tx
    .select({
      userId: messages.senderUserId,
      fullName: users.fullName,
      replies: sql<number>`count(*)::int`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .leftJoin(users, eq(users.id, messages.senderUserId))
    .where(
      sql`${conversations.leadId} = ${leadId} and ${messages.role} = 'assistant'
        and (${messages.senderUserId} is not null or ${messages.humanViaProvider})`,
    )
    .groupBy(messages.senderUserId, users.fullName)
    .orderBy(desc(sql`count(*)`))
  return rows.map((r) => ({
    user: r.userId ? { id: r.userId, fullName: r.fullName ?? '' } : null,
    replies: Number(r.replies),
  }))
}
