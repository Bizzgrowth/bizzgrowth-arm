import {
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type ReplySuggestion,
  type SuggestReplyInput,
} from '@inmobiliaria/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { aiUsageDaily } from '../../../db/schema'
import type { SuggestReplyResult } from '../../../integrations/ai/assist'
import { audit } from '../../../lib/audit'
import { AppError, errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import { localParts, safeTimezone } from '../../appointments/rules'
import { fichaLinks, keepKnownUrls } from '../../copilot/links'
import { botCtx, tenantInfo } from '../../messaging/store'
import { itemIn } from '../service'
import { loadLeadContext, loadThread } from './context'

/*
 * RESPUESTA SUGERIDA por la IA para el asesor (CANALES-Y-BANDEJA.md §23). Un BORRADOR: la
 * API nunca lo envía; el asesor lo pone en el cuadro de texto, lo edita o lo descarta.
 *   1. Visibilidad: la misma regla que la fila de la Bandeja (ajeno o inexistente = 404).
 *   2. Hay un mensaje del cliente al que responder (si no, 409).
 *   3. Reutiliza la sugerencia del MISMO último mensaje (15 min, sin gastar) salvo «Otra».
 *   4. Tope diario por inmobiliaria (`settings.inbox.ai_reply_suggest_daily_limit`, día local):
 *      cuenta en `ai_usage_daily` con el origen `suggest` (también las fallidas) → 429.
 *   5. IA con la cadena de la plataforma; el consumo va a `ai_usage_*` y la auditoría registra
 *      quién la pidió, para qué mensaje y cómo (sin el texto: es contenido del chat).
 * Enlaces: solo los de las fichas públicas que se le dieron (el resto se cambia, links.ts).
 */

const CACHE_TTL_MS = 15 * 60_000
const CACHE_MAX = 500
type Cached = { at: number; text: string; gaps: string[] }
const cache = new Map<string, Cached>()

/** Solo pruebas. */
export const clearSuggestCache = () => cache.clear()

function remember(key: string, value: Cached) {
  cache.set(key, value)
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

/** Sugerencias del día local de la inmobiliaria (todas las filas de `suggest`). */
async function usedToday(deps: AppDeps, tenantId: string, day: string): Promise<number> {
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ n: sql<number>`coalesce(sum(${aiUsageDaily.turns}), 0)::int` })
        .from(aiUsageDaily)
        .where(
          and(
            eq(aiUsageDaily.tenantId, tenantId),
            eq(aiUsageDaily.day, day),
            eq(aiUsageDaily.source, 'suggest'),
          ),
        ),
    { readOnly: true },
  )
  return row?.n ?? 0
}

const limitReached = (limit: number) =>
  new AppError(
    429,
    'AI_SUGGEST_LIMIT',
    `La inmobiliaria llegó al tope de ${limit} respuestas sugeridas de hoy. Un administrador lo puede subir en Configuración › Bandeja.`,
    { limit },
  )

const failed = () =>
  new AppError(
    502,
    'AI_SUGGEST_FAILED',
    'La IA no pudo preparar la sugerencia en este momento. Escribe tu respuesta o inténtalo en un rato.',
  )

export async function suggestReply(
  deps: AppDeps,
  scope: Scope,
  conversationId: string,
  input: SuggestReplyInput,
  now: Date,
): Promise<ReplySuggestion> {
  const tenantId = scope.auth.tenant.id
  // 1. Lo que el usuario puede ver (404 genérico si no).
  const item = await scope.db.read((tx) => itemIn(tx, scope, conversationId, now))
  const leadId = item.lead.id
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  const timezone = info?.settings.timezone ?? 'America/Bogota'
  const settings = info?.settings.inbox ?? INBOX_MEDIA_SETTINGS_DEFAULTS
  const limit = settings.ai_reply_suggest_daily_limit
  const day = localParts(now, safeTimezone(timezone)).ymd

  const thread = await deps.data.withTenant(botCtx(tenantId), (tx) => loadThread(tx, leadId))
  // 2. Sin mensaje del cliente no hay nada que responder.
  if (!thread.lastClientId) {
    throw errors.invalidState('El cliente aún no ha escrito: no hay nada que responder.')
  }
  const key = `${tenantId}:${leadId}:${thread.lastClientId}`
  const hit = input.fresh ? undefined : cache.get(key)
  if (hit && now.getTime() - hit.at < CACHE_TTL_MS) {
    return {
      text: hit.text,
      gaps: hit.gaps,
      forMessageId: thread.lastClientId,
      cached: true,
      usage: { used: await usedToday(deps, tenantId, day), limit },
    }
  }
  // 4. Tope diario (antes de gastar).
  const used = await usedToday(deps, tenantId, day)
  if (used >= limit) throw limitReached(limit)

  const ai = deps.integrations.ai
  if (!ai.configured || !ai.assist) throw errors.notConfigured('El servicio de IA')
  const link = await fichaLinks(deps, scope.auth.tenant.slug)
  const lead = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    loadLeadContext(tx, { leadId, timezone, now, link }),
  )
  const started = Date.now()
  let out: SuggestReplyResult | null = null
  try {
    out = await ai.assist.suggestReply({
      llm: await resolveLlmChain(deps),
      tenant: { id: tenantId, name: info?.name ?? scope.auth.tenant.name, timezone },
      now: now.toISOString(),
      advisor_name: scope.auth.fullName,
      channel: item.lead.channel,
      ...lead,
      messages: thread.messages,
    })
  } catch (err) {
    scope.log.warn({ err: String(err) }, 'respuesta sugerida: la IA no respondió')
  }
  const text = out?.text?.trim() ?? ''
  await recordAiUsage(deps, {
    tenantId,
    source: 'suggest',
    leadId,
    conversationId,
    version: null,
    usage: out?.usage ?? null,
    tools: [],
    durationMs: Date.now() - started,
    outcome: !out ? 'error' : text ? 'ok' : 'fallback',
    timezone,
    occurredAt: now,
  })
  // 5. Auditoría (sin el texto) también si falló: queda quién lo pidió y para qué mensaje.
  await scope.db.run((tx) =>
    audit(tx, scope, {
      action: 'conversation.reply_suggested',
      entity: 'conversation',
      entityId: conversationId,
      diff: {
        trigger: input.trigger,
        fresh: input.fresh,
        forMessageId: thread.lastClientId,
        ok: Boolean(text),
        chars: text.length,
        gaps: out?.gaps?.length ?? 0,
      },
    }),
  )
  if (!text) throw failed()
  // Solo enlaces del dominio propio (fichas públicas): nada inventado ni acortado.
  const known = new Set<string>([deps.env.PUBLIC_APP_URL])
  const safe = keepKnownUrls(text, known).slice(0, 2000)
  const gaps = (out?.gaps ?? [])
    .map((g) => g.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 3)
  remember(key, { at: now.getTime(), text: safe, gaps })
  return {
    text: safe,
    gaps,
    forMessageId: thread.lastClientId,
    cached: false,
    usage: { used: used + 1, limit },
  }
}
