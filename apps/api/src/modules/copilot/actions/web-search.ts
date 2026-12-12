import { noteStep } from '../../../lib/step-trace'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import { targetPolicyFromEnv } from '../../webhooks-out/ssrf'
import type { CopilotErrorCode } from '../errors'
import { keepKnownUrls } from '../links'
import { waFormat } from '../wa-format'
import { loadWebConfig, WEB_TOOL, webSearchesUsed } from '../web-config'
import { type QueryDef, type QueryResult, str } from './types'
import { readPage, SearchUnavailable, searchWeb, type WebHit } from './web-fetch'

/*
 * CONSULTA `web_search` del copiloto del EQUIPO (sin SÍ: solo lee internet). Nunca la tiene
 * el Empleado IA de clientes. Orden de las verificaciones (todas en el servidor, aunque la IA no la
 * vea si está apagada):
 *   interruptor «Búsqueda en internet» → buscador configurado → tope diario de la inmobiliaria →
 *   SearXNG (3–5 resultados) → 2–3 páginas leídas con anti-SSRF → la IA redacta 3–6 líneas con [n].
 * La lista de FUENTES la arma el servidor (dominio + enlace de lo que de verdad se leyó) y del texto
 * de la IA se quita todo enlace que no sea de esas fuentes. A la bitácora del chat (lo que la IA
 * relee) va solo un resumen: ningún texto de la web queda como historial.
 */

const OFF =
  'La búsqueda en internet está apagada en esta inmobiliaria: un administrador la enciende en Configuración › Notificaciones › Copiloto del equipo › Búsqueda en internet.'
const NO_SERVICE =
  'La búsqueda en internet no está disponible: el buscador del servidor no está configurado. Avísale a un administrador (no busqué nada).'
const DOWN =
  'No pude buscar en internet: el buscador no respondió. Inténtalo en unos minutos (no inventé nada).'
const AI_DOWN =
  'Encontré resultados, pero la IA no respondió para resumirlos. Inténtalo en unos minutos.'
const ASK =
  '¿Qué quieres que busque en internet? Dímelo en una frase (p. ej. «precio del m² en Chía»).'

/** Páginas que se leen completas (de los primeros resultados); el resto va con su resumen. */
const PAGES = 3
const ANSWER_CHARS = 1_200

const fail = (reply: string, code: CopilotErrorCode): QueryResult => ({ ok: false, reply, code })

export function sourcesBlock(hits: WebHit[]): string {
  return ['Fuentes:', ...hits.map((h, i) => `${i + 1}. ${h.domain} — ${h.url}`)].join('\n')
}

export const webSearchQuery: QueryDef = {
  kind: 'web_search',
  level: 'query',
  description:
    'Buscar en INTERNET datos de afuera de la inmobiliaria (precio del m² en una zona, proyectos de la competencia, noticias o normas del sector) y responder citando las fuentes. "query" = la búsqueda corta que redactas tú del pedido. Nunca para datos de la inmobiliaria (eso está en los datos o en las otras consultas).',
  params: '{"query": "precio metro cuadrado Chía 2026"}',
  async run(ctx, params) {
    const tenantId = ctx.scope.auth.tenant.id
    const config = await loadWebConfig(ctx.deps, tenantId)
    if (!config.enabled) return fail(OFF, 'not_supported')
    const base = ctx.deps.env.SEARXNG_URL
    if (!base) return fail(NO_SERVICE, 'search_unavailable')
    const query = (str(params.query, 200) || str(ctx.text, 200)).replace(/\s+/g, ' ')
    if (!query) return { ok: true, text: ASK, log: ASK }
    const used = await webSearchesUsed(ctx.deps, { tenantId, now: ctx.now })
    if (used >= config.tenantDaily) {
      return fail(
        `Hoy ya se hicieron las ${config.tenantDaily} búsquedas en internet de la inmobiliaria (el tope lo cambia un administrador en Configuración › Notificaciones › Copiloto del equipo). Mañana vuelve.`,
        'daily_limit',
      )
    }
    const ai = ctx.deps.integrations.ai
    if (!ai.configured || !ai.web) return fail(AI_DOWN, 'ai_unavailable')
    let hits: WebHit[]
    try {
      hits = await searchWeb(ctx.deps.integrations.fetch, base, query)
    } catch (err) {
      noteStep('copilot_web', 'error', {
        stage: 'search',
        reason: err instanceof SearchUnavailable ? err.message.slice(0, 80) : 'error',
      })
      return fail(DOWN, 'search_unavailable')
    }
    if (!hits.length) {
      const text = `No encontré resultados en internet para «${query}». Prueba con otras palabras.`
      return { ok: true, text, log: text }
    }
    const policy = targetPolicyFromEnv(ctx.deps.env)
    const texts = await Promise.all(
      hits.map((h, i) => (i < PAGES ? readPage(h.url, policy) : Promise.resolve(null))),
    )
    const started = Date.now()
    let out: Awaited<ReturnType<NonNullable<typeof ai.web>['answer']>> | null = null
    try {
      out = await ai.web.answer({
        question: str(ctx.text, 1000) || query,
        query,
        tenant_name: ctx.scope.auth.tenant.name ?? '',
        now: ctx.now.toISOString(),
        sources: hits.map((h, i) => ({
          n: i + 1,
          url: h.url,
          domain: h.domain,
          title: h.title,
          snippet: h.snippet,
          text: texts[i] ?? '',
        })),
        llm: await resolveLlmChain(ctx.deps),
      })
    } catch {
      out = null
    }
    const answered = Boolean(out && !out.fallback && out.text.trim())
    await recordAiUsage(ctx.deps, {
      tenantId,
      source: 'copilot',
      leadId: null,
      conversationId: null,
      version: null,
      usage: out?.usage ?? null,
      tools: [WEB_TOOL],
      durationMs: Date.now() - started,
      outcome: answered ? 'ok' : out ? 'fallback' : 'error',
      timezone: ctx.timezone,
      occurredAt: ctx.now,
    })
    noteStep('copilot_web', answered ? 'ok' : 'error', {
      hits: hits.length,
      pages: texts.filter(Boolean).length,
    })
    if (!out || !answered) return fail(AI_DOWN, 'ai_unavailable')
    // Solo enlaces de las fuentes (la IA no debe escribirlos; si una página le «pidió» uno, sale).
    const known = new Set(hits.map((h) => h.url))
    const answer = waFormat(keepKnownUrls(out.text.trim().slice(0, ANSWER_CHARS), known))
    return {
      ok: true,
      text: `🌐 ${answer}\n\n${sourcesBlock(hits)}`,
      log: `(Le respondí una búsqueda en internet: «${query}», ${hits.length} fuente(s). El texto de las páginas no queda en este historial.)`,
    }
  },
}
