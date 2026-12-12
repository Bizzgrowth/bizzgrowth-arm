import { MEMORY_DEPTH_BUDGET } from '@inmobiliaria/contracts'
import { and, count, desc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { conversations, leadMemory, messages } from '../../db/schema'
import type { SummarizeMemoryRequest } from '../../integrations/ai/client'
import { errorMessage } from '../../integrations/http'
import { resolveLlmChain } from '../ai-providers/chain'
import { aiTextOf, aiTraceColumns } from './ai-trace'
import type { PipelineDeps } from './pipeline'
import { botCtx, logStep } from './store'

/*
 * Memoria sin pérdida del asistente, por lead (docs/api/ai-service.md §A.2 "Memoria").
 *
 *  - Ventana reciente: los mensajes más nuevos del lead (todas sus conversaciones) que caben en
 *    el presupuesto del nodo Memoria (`MEMORY_DEPTH_BUDGET`; por defecto ≈ 12 000 tokens y 80
 *    mensajes). HISTORY_* = la profundidad normal, que usa también el resumen.
 *  - Resumen acumulado (`lead_memory.summary`): lo anterior a la ventana. Cuando hay mensajes que
 *    salieron de la ventana sin resumir, se resumen (con el resumen previo y el perfil) por
 *    `/memory/summarize`; `summarized_through` marca hasta dónde.
 *  - Perfil (`lead_memory.profile`): lo devuelve la IA en cada turno ya fusionado sin pérdida.
 *  - Historial literal completo: `messages`, consultable con la herramienta `consultar_historial`
 *    (pasarela `search-history`), siempre acotado al lead del turno.
 *
 * TODA consulta filtra por tenant (RLS + condición explícita) y por el lead del turno, que sale
 * del trabajo de respuesta (servidor), nunca de un parámetro del modelo.
 */

export const HISTORY_CHAR_BUDGET = MEMORY_DEPTH_BUDGET.normal.tokens * 4
export const HISTORY_MAX_MESSAGES = MEMORY_DEPTH_BUDGET.normal.messages
/** Mensajes más nuevos que nunca se resumen (siguen literales en la ventana). */
export const SUMMARY_KEEP_RECENT = 12
export const SUMMARY_BATCH_MAX = 200
const PROFILE_MAX_BYTES = 32_000
const BOT_ROLES = ['user', 'assistant'] as const

export interface WindowMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: Date
}

export interface TurnMemory {
  summary: string | null
  profile: Record<string, unknown>
  summarizedThrough: Date | null
  window: WindowMessage[]
  messagesTotal: number
  /** Mensajes anteriores a la ventana que tampoco están en el resumen. */
  messagesNotInWindow: number
}

/** Mensajes de UN lead (todas sus conversaciones) en UN tenant. */
const leadMessages = (tenantId: string, leadId: string) =>
  and(
    eq(messages.tenantId, tenantId),
    inArray(
      messages.conversationId,
      sql`(select c.id from public.conversations c
            where c.lead_id = ${leadId}::uuid and c.tenant_id = ${tenantId}::uuid)`,
    ),
    inArray(messages.role, [...BOT_ROLES]),
  )

/**
 * Mensajes posteriores a lo ya resumido. Se compara en SQL contra la columna guardada
 * (microsegundos): un Date de JS solo tiene milisegundos y contaría el último resumido.
 */
const afterSummary = (leadId: string) =>
  sql`${messages.createdAt} > coalesce((select lm.summarized_through from public.lead_memory lm
        where lm.lead_id = ${leadId}::uuid), '-infinity'::timestamptz)`

/** Ventana por presupuesto de caracteres (lo más nuevo primero; siempre al menos 2). */
export function fitWindow<T extends { content: string }>(newestFirst: T[], budget: number): T[] {
  const kept: T[] = []
  let used = 0
  for (const m of newestFirst) {
    const cost = Math.min(m.content.length, 1500) + 20
    if (kept.length >= 2 && used + cost > budget) break
    used += cost
    kept.push(m)
  }
  return kept.reverse()
}

export async function loadMemoryRow(tx: Tx, tenantId: string, leadId: string) {
  const [row] = await tx
    .select()
    .from(leadMemory)
    .where(and(eq(leadMemory.leadId, leadId), eq(leadMemory.tenantId, tenantId)))
  return row ?? null
}

/**
 * Memoria + ventana para el turno: todos los mensajes del lead hasta el último pendiente,
 * EXCEPTO los pendientes del cliente (van juntos en `inbound`). Así entra también lo que un
 * asesor escribió a mano mientras el cliente esperaba (no se pierde nada).
 */
export async function loadTurnMemory(
  tx: Tx,
  tenantId: string,
  leadId: string,
  pending: { ids: string[]; lastId: string },
  /** ventana del nodo Memoria (`normal` = los valores por defecto; `wide` = más amplia). */
  limits: { maxMessages: number; charBudget: number } = {
    maxMessages: HISTORY_MAX_MESSAGES,
    charBudget: HISTORY_CHAR_BUDGET,
  },
): Promise<TurnMemory> {
  const before = and(
    sql`${messages.createdAt} <= (select m.created_at from public.messages m where m.id = ${pending.lastId}::uuid)`,
    pending.ids.length ? notInArray(messages.id, pending.ids) : undefined,
  )
  const row = await loadMemoryRow(tx, tenantId, leadId)
  const recent = await tx
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      createdAt: messages.createdAt,
      ...aiTraceColumns,
    })
    .from(messages)
    .where(and(leadMessages(tenantId, leadId), before))
    .orderBy(desc(messages.createdAt))
    .limit(limits.maxMessages)
  // lo editado o borrado va marcado (`ai-trace.ts`).
  const window = fitWindow(
    recent.map((m) => ({
      id: m.id,
      role: m.role as WindowMessage['role'],
      content: aiTextOf(m),
      createdAt: m.createdAt,
    })),
    limits.charBudget,
  )
  const [total] = await tx
    .select({ n: count() })
    .from(messages)
    .where(and(leadMessages(tenantId, leadId), before))
  let notInWindow = 0
  const first = window[0]
  if (first) {
    const [gap] = await tx
      .select({ n: count() })
      .from(messages)
      .where(
        and(
          leadMessages(tenantId, leadId),
          sql`${messages.createdAt} < (select m.created_at from public.messages m where m.id = ${first.id}::uuid)`,
          afterSummary(leadId),
        ),
      )
    notInWindow = gap?.n ?? 0
  }
  return {
    summary: row?.summary ?? null,
    profile: (row?.profile ?? {}) as Record<string, unknown>,
    summarizedThrough: row?.summarizedThrough ?? null,
    window,
    messagesTotal: total?.n ?? 0,
    messagesNotInWindow: notInWindow,
  }
}

function cleanProfile(profile: unknown): Record<string, unknown> | null {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null
  const json = JSON.stringify(profile)
  if (json.length > PROFILE_MAX_BYTES) return null
  return JSON.parse(json) as Record<string, unknown>
}

/** Guarda el perfil devuelto por la IA (ya fusionado sin pérdida). Inválido → se ignora. */
export async function saveProfile(
  tx: Tx,
  tenantId: string,
  leadId: string,
  profile: unknown,
): Promise<boolean> {
  const clean = cleanProfile(profile)
  if (!clean) return false
  await tx
    .insert(leadMemory)
    .values({ tenantId, leadId, profile: clean })
    .onConflictDoUpdate({ target: leadMemory.leadId, set: { profile: clean } })
  return true
}

/**
 * Si hay mensajes que salieron de la ventana sin estar en el resumen, los resume (en lote,
 * dejando literales los SUMMARY_KEEP_RECENT más nuevos). Nunca lanza: un fallo deja todo como
 * estaba (la ventana y `consultar_historial` siguen cubriendo lo literal).
 */
export async function maybeSummarize(
  deps: PipelineDeps,
  args: { tenantId: string; leadId: string; phone: string; tenantName: string; timezone: string },
): Promise<'skipped' | 'updated' | 'failed'> {
  const { tenantId, leadId } = args
  try {
    const plan = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const row = await loadMemoryRow(tx, tenantId, leadId)
      const recent = await tx
        .select({ id: messages.id, content: messages.content, createdAt: messages.createdAt })
        .from(messages)
        .where(leadMessages(tenantId, leadId))
        .orderBy(desc(messages.createdAt))
        .limit(HISTORY_MAX_MESSAGES)
      const window = fitWindow(recent, HISTORY_CHAR_BUDGET)
      const windowStart = window[0]
      if (!windowStart) return null
      const before = (id: string) =>
        sql`${messages.createdAt} < (select m.created_at from public.messages m where m.id = ${id}::uuid)`
      // Solo se resume cuando hay mensajes FUERA de la ventana que no están en el resumen.
      const [gap] = await tx
        .select({ n: count() })
        .from(messages)
        .where(and(leadMessages(tenantId, leadId), before(windowStart.id), afterSummary(leadId)))
      if (!gap?.n) return null
      // Corte: todo lo anterior a la ventana y, en lote, lo anterior a los KEEP más nuevos.
      const keep = recent[Math.min(SUMMARY_KEEP_RECENT, recent.length) - 1]
      const cutoffId =
        keep && keep.createdAt.getTime() > windowStart.createdAt.getTime()
          ? keep.id
          : windowStart.id
      const batch = await tx
        .select({
          id: messages.id,
          role: messages.role,
          content: messages.content,
          createdAt: messages.createdAt,
          ...aiTraceColumns,
        })
        .from(messages)
        .where(and(leadMessages(tenantId, leadId), before(cutoffId), afterSummary(leadId)))
        .orderBy(messages.createdAt)
        .limit(SUMMARY_BATCH_MAX)
      if (batch.length === 0) return null
      return { row, batch }
    })
    if (!plan) return 'skipped'
    const last = plan.batch[plan.batch.length - 1]
    if (!last) return 'skipped'
    const req: SummarizeMemoryRequest = {
      // misma cadena de respaldo que el turno (null = configuración del servidor).
      llm: await resolveLlmChain(deps),
      tenant: { id: tenantId, name: args.tenantName, timezone: args.timezone },
      previous_summary: plan.row?.summary ?? null,
      profile: (plan.row?.profile ?? {}) as Record<string, unknown>,
      messages: plan.batch.map((m) => ({
        role: m.role,
        content: aiTextOf(m),
        created_at: m.createdAt.toISOString(),
      })),
    }
    const started = Date.now()
    const out = await deps.integrations.ai.summarizeMemory(req)
    const summary = out.summary.trim()
    if (!summary) throw new Error('resumen vacío')
    const profile = cleanProfile(out.profile) ?? req.profile
    await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      const through = sql`(select m.created_at from public.messages m where m.id = ${last.id}::uuid)`
      await tx
        .insert(leadMemory)
        .values({
          tenantId,
          leadId,
          summary,
          profile,
          summarizedThrough: through,
          summarizedMessages: plan.batch.length,
        })
        .onConflictDoUpdate({
          target: leadMemory.leadId,
          set: {
            summary,
            profile,
            summarizedThrough: through,
            summarizedMessages: sql`${leadMemory.summarizedMessages} + ${plan.batch.length}`,
          },
        })
    })
    await logStep(deps, {
      tenantId,
      phone: args.phone,
      leadId,
      step: 'memory_summary',
      status: 'ok',
      durationMs: Date.now() - started,
      details: { messages: plan.batch.length, fallback: out.fallback },
    })
    return 'updated'
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), tenantId, leadId }, 'no se pudo resumir la memoria')
    await logStep(deps, {
      tenantId,
      phone: args.phone,
      leadId,
      step: 'memory_summary',
      status: 'error',
      details: { error: errorMessage(err).slice(0, 300) },
    })
    return 'failed'
  }
}

// ---------------------------------------------------------------------------
// Búsqueda en el historial del lead (pasarela `search-history`)
// ---------------------------------------------------------------------------

export interface HistoryQuery {
  query?: string
  role?: 'user' | 'assistant'
  dateFrom?: string
  dateTo?: string
  page: number
  pageSize: number
  timezone: string
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/** Mensajes de UN lead que coinciden (todas las palabras, sin tildes), del más nuevo al más viejo. */
export async function searchLeadHistory(
  tx: Tx,
  scope: { tenantId: string; leadId: string },
  q: HistoryQuery,
) {
  const words = (q.query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[¿¡"'(]+|[?!.,;:"')]+$/g, ''))
    .filter((w) => w.length >= 2)
    .slice(0, 8)
  const conds = [leadMessages(scope.tenantId, scope.leadId)]
  for (const w of words) {
    conds.push(
      sql`public.unaccent('public.unaccent'::regdictionary, lower(${messages.content})) like
          '%' || public.unaccent('public.unaccent'::regdictionary, ${escapeLike(w)}) || '%'`,
    )
  }
  if (q.role) conds.push(eq(messages.role, q.role))
  if (q.dateFrom) {
    conds.push(
      sql`${messages.createdAt} >= (${q.dateFrom.slice(0, 10)}::date)::timestamp at time zone ${q.timezone}`,
    )
  }
  if (q.dateTo) {
    conds.push(
      sql`${messages.createdAt} < ((${q.dateTo.slice(0, 10)}::date + 1))::timestamp at time zone ${q.timezone}`,
    )
  }
  const where = and(...conds)
  const rows = await tx
    .select({
      role: messages.role,
      content: messages.content,
      createdAt: messages.createdAt,
      ...aiTraceColumns,
    })
    .from(messages)
    .where(where)
    .orderBy(desc(messages.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  const [total] = await tx.select({ n: count() }).from(messages).where(where)
  const n = total?.n ?? 0
  return {
    messages: rows.map((r) => ({
      role: r.role,
      content: aiTextOf(r),
      created_at: r.createdAt.toISOString(),
    })),
    page: q.page,
    page_size: q.pageSize,
    total: n,
    has_more: q.page * q.pageSize < n,
  }
}

/** La conversación pertenece al lead y al tenant indicados (defensa ante trabajos mezclados). */
export async function conversationBelongs(
  tx: Tx,
  ids: { tenantId: string; leadId: string; conversationId: string },
): Promise<boolean> {
  const [row] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, ids.conversationId),
        eq(conversations.leadId, ids.leadId),
        eq(conversations.tenantId, ids.tenantId),
      ),
    )
  return Boolean(row)
}
