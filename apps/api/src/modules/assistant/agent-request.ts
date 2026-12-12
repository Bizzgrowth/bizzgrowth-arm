import { type AssistantConfig, MEMORY_DEPTH_BUDGET } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import type { AgentRunRequest, AgentRunResult } from '../../integrations/ai/client'
import { errorMessage } from '../../integrations/http'
import { resolveLlmChain } from '../ai-providers/chain'
import type { TenantInfo } from '../messaging/store'
import { mintTurnToken, type TurnMode, type TurnScopeInput } from '../messaging/turn-token'
import { catalogUrls, compileRuntime, type RuntimeVersion, tenantProfile } from './compile'
import { AgentTimeoutError, agentTimeoutMs, withAgentDeadline } from './deadline'
import { normalizeAgentResult } from './internal-markers'
import type { PublishedAssistantConfig } from './runtime'

/*
 * UNA SOLA construcción del turno del asistente (ASISTENTE-CONFIGURABLE.md §11): la usan el
 * pipeline de WhatsApp/Instagram/Messenger (`messaging/pipeline/turn.ts`), el chat de prueba del
 * módulo (`test-chat.ts`) y el del monitor. Lo que cambia entre ellos son SOLO los datos del
 * cliente (lead real vs. sesión de prueba) y el modo del `turn_token`; el bloque del asistente,
 * el perfil de la inmobiliaria, el RAG, las herramientas, el plazo y el filtro de salida son los
 * mismos.
 */

/** Configuración con la que corre un turno y su identificación (va en `assistant_config`). */
export interface TurnAssistant {
  config: AssistantConfig
  version: RuntimeVersion
}

/** La publicada que lee el pipeline en cada turno (`runtime.ts`). */
export function turnAssistantOf(p: PublishedAssistantConfig): TurnAssistant {
  return {
    config: p.config,
    version: p.version
      ? { id: p.version.id, number: p.version.number, mode: 'published' }
      : { id: null, number: null, mode: 'default' },
  }
}

/** Ventana literal del historial según el nodo Memoria (≈ 4 caracteres por token). */
export function memoryLimits(config: AssistantConfig): { maxMessages: number; charBudget: number } {
  const depth = MEMORY_DEPTH_BUDGET[config.nodes.memory.depth]
  return { maxMessages: depth.messages, charBudget: depth.tokens * 4 }
}

export interface AgentTurnInput {
  info: TenantInfo
  assistant: TurnAssistant
  now: Date
  lead: AgentRunRequest['lead']
  conversation: AgentRunRequest['conversation']
  memory?: AgentRunRequest['memory']
  channel?: AgentRunRequest['channel']
  context: AgentRunRequest['context']
  appointments: AgentRunRequest['appointments']
  ragContext: string | null
  inbound: AgentRunRequest['inbound']
}

/** Petición a `/agent/run` (sin `turn_token`: lo firma `runAgentTurn` justo antes de llamar). */
export function buildAgentRequest(
  env: Pick<AppDeps['env'], 'PUBLIC_APP_URL'>,
  input: AgentTurnInput,
): AgentRunRequest {
  const { info, assistant } = input
  const extra = assistant.config.nodes.rules.extra_instructions
  return {
    tenant: {
      id: info.id,
      name: info.name,
      slug: info.slug,
      // Con `assistant_config` la IA usa las instrucciones del nodo Reglas; esto es lo mismo
      // para una IA anterior al bloque (nunca las columnas viejas si el módulo las cambió).
      bot_prompt: extra || null,
      public_catalog_url: catalogUrls(env.PUBLIC_APP_URL, info.slug).list_url,
      currency: info.settings.default_currency,
      timezone: info.settings.timezone,
    },
    lead: input.lead,
    conversation: input.conversation,
    ...(input.memory ? { memory: input.memory } : {}),
    ...(input.channel ? { channel: input.channel } : {}),
    context: input.context,
    appointments: input.appointments,
    rag_context: input.ragContext,
    inbound: input.inbound,
    now: input.now.toISOString(),
    tenant_profile: tenantProfile(info, assistant.config, env.PUBLIC_APP_URL),
    assistant_config: compileRuntime(assistant.config, {
      version: assistant.version,
      info,
      publicAppUrl: env.PUBLIC_APP_URL,
      now: input.now,
    }),
  }
}

export interface AgentTurnOutcome {
  result: AgentRunResult | null
  failure: string | null
  /** La API dejó de esperar (plazo vencido). */
  timedOut: boolean
  durationMs: number
}

/**
 * Firma el `turn_token` con el plazo de ESTE turno (`deadline` = ahora + plazo; la pasarela
 * rechaza escrituras después), añade la cadena de modelos de la plataforma (`llm`, con
 * respaldo si uno falla; null = configuración del servidor) y llama a la IA cortando a ese
 * mismo plazo. Nunca lanza: un fallo vuelve como `failure` y el llamador decide la contingencia.
 */
export async function runAgentTurn(
  deps: Pick<AppDeps, 'env' | 'integrations' | 'data' | 'cipher' | 'logger'>,
  request: AgentRunRequest,
  scope: Omit<TurnScopeInput, 'mode' | 'deadline'> & { mode: TurnMode },
): Promise<AgentTurnOutcome> {
  const timeout = await agentTimeoutMs(deps)
  request.llm = await resolveLlmChain(deps)
  const now = deps.integrations.clock.now()
  request.turn_token = mintTurnToken(
    deps.env.APP_ENCRYPTION_KEY,
    { ...scope, deadline: now.getTime() + timeout },
    now,
  )
  const started = Date.now()
  try {
    const raw = await withAgentDeadline(timeout, () =>
      deps.integrations.ai.runAgent(request, { timeoutMs: timeout }),
    )
    // sin textos internos («Sin respuesta: …» = turno sin respuesta; marcas del historial).
    const result = normalizeAgentResult(raw)
    return { result, failure: null, timedOut: false, durationMs: Date.now() - started }
  } catch (err) {
    const durationMs = Date.now() - started
    return {
      result: null,
      failure: errorMessage(err),
      timedOut: err instanceof AgentTimeoutError || durationMs >= timeout,
      durationMs,
    }
  }
}

/** Nombres de las herramientas que usó la IA (de `tool_trace`; si no, de las acciones). */
export function toolNames(result: AgentRunResult | null): string[] {
  if (!result) return []
  const trace = Array.isArray(result.tool_trace) ? result.tool_trace : []
  const names = trace
    .map((t) => (t && typeof t === 'object' ? (t as { name?: unknown }).name : null))
    .filter((n): n is string => typeof n === 'string' && n.length > 0)
  return names
}

/** Resultado del turno para `ai_usage_turns`. */
export function usageOutcome(o: AgentTurnOutcome): 'ok' | 'fallback' | 'timeout' | 'error' {
  if (o.result) return o.result.fallback ? 'fallback' : 'ok'
  return o.timedOut ? 'timeout' : 'error'
}
