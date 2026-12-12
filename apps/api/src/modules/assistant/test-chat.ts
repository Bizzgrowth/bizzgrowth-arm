import { randomUUID } from 'node:crypto'
import { type AssistantTrace, LEGAL_DOCUMENTS, messagingNoticeText } from '@inmobiliaria/contracts'
import type { AppDeps } from '../../context'
import type { AgentRunResult } from '../../integrations/ai/client'
import { AppError } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { classifyAiFailure } from '../ai-alerts/classify'
import { recordAiUsage } from '../ai-usage/record'
import { startAssistantActivity } from '../messaging/assistant-activity/activity'
import { traceContent } from '../messaging/assistant-activity/trace'
import { fitWindow } from '../messaging/memory'
import { NO_REPLY_SKIP, noReplyMotive, noReplyTraceReason } from '../messaging/pipeline/no-reply'
import { botCtx, type TenantInfo, tenantInfo } from '../messaging/store'
import {
  type AgentTurnOutcome,
  buildAgentRequest,
  memoryLimits,
  runAgentTurn,
  type TurnAssistant,
  toolNames,
  usageOutcome,
} from './agent-request'
import { type KnowledgeResult, knowledgeQuery, retrieveKnowledge } from './knowledge'
import { applyTurnKnowledge, turnKnowledge } from './knowledge-turn'
import { filterAgentReply, type ReplyFilterResult } from './reply-filter'
import { pushExchange, type TestSession, testSession } from './test-session'

/*
 * Turno de PRUEBA del asistente (ASISTENTE-CONFIGURABLE.md §11): EXACTAMENTE la construcción de
 * producción (`buildAgentRequest`: bloque del asistente, perfil, herramientas por nodo, RAG con
 * el nodo Conocimiento, plazo, filtro de salida con "Nunca decir", aviso de privacidad) sobre una
 * sesión en memoria con lead y conversación ficticios. El `turn_token` va en `mode: 'test'`: la
 * pasarela ejecuta las herramientas en una transacción que se deshace (nada queda) y nada se
 * envía por ningún canal; la contingencia no escala (solo se indica que en producción lo haría).
 * Lo usan `POST /v1/assistant/test-chat` (borrador, publicada o una versión) y el chat del
 * monitor (la publicada).
 */

export type TestChatDeps = Pick<AppDeps, 'env' | 'integrations' | 'data' | 'logger' | 'cipher'>

export interface TestTurnInput {
  /** Clave de la sesión dentro de la inmobiliaria (admin del módulo o teléfono del monitor). */
  sessionKey: string
  /** Teléfono de prueba del turno (`+test_…`). */
  phone: string
  assistant: TurnAssistant
  message: string
  contactName?: string
  profile?: Record<string, unknown>
}

export interface TestTurnResult {
  response: string
  privacyNotice: string | null
  result: AgentRunResult | null
  outcome: AgentTurnOutcome
  fallback: boolean
  rag: KnowledgeResult | null
  filter: ReplyFilterResult | null
  session: TestSession
  /** traza plegable (misma forma que la de la Bandeja). */
  turnTrace: AssistantTrace
}

const notConfigured = () =>
  new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'La IA no está configurada (GOOGLE_API_KEY)')

function fallbackText(deps: TestChatDeps, info: TenantInfo): string {
  const custom = info.rawSettings.bot_fallback_message
  return typeof custom === 'string' && custom.trim() ? custom : deps.env.BOT_FALLBACK_MESSAGE
}

async function safeRag(
  deps: TestChatDeps,
  tenantId: string,
  query: string,
  assistant: TurnAssistant,
): Promise<KnowledgeResult | null> {
  try {
    return await retrieveKnowledge(
      { ai: deps.integrations.ai, run: (fn) => deps.data.withTenant(botCtx(tenantId), fn) },
      tenantId,
      query,
      assistant.config.nodes.knowledge,
    )
  } catch (err) {
    deps.logger.warn({ err, tenantId }, 'RAG no disponible en el chat de prueba')
    return null
  }
}

export async function runTestTurn(
  deps: TestChatDeps,
  scope: Scope,
  input: TestTurnInput,
): Promise<TestTurnResult> {
  const tenantId = scope.auth.tenant.id
  const info = await scope.db.read((tx) => tenantInfo(tx, tenantId))
  if (!info) throw new AppError(404, 'NOT_FOUND', 'Inmobiliaria no encontrada')
  if (!deps.integrations.ai.configured) throw notConfigured()
  const now = deps.integrations.clock.now()
  const session = testSession(tenantId, input.sessionKey, input.phone, now.getTime())
  if (input.profile) session.profile = { ...input.profile }
  const { assistant } = input
  const limits = memoryLimits(assistant.config)
  const window = fitWindow(
    [...session.messages].reverse().slice(0, limits.maxMessages),
    limits.charBudget,
  )
  const found = await safeRag(
    deps,
    tenantId,
    knowledgeQuery(input.message, session.profile),
    assistant,
  )
  const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}${LEGAL_DOCUMENTS.notice.path}`
  const privacyNotice =
    deps.env.BOT_PRIVACY_NOTICE && !session.noticeShown
      ? messagingNoticeText(info.name, link)
      : null

  const request = buildAgentRequest(deps.env, {
    info,
    assistant,
    now,
    lead: {
      id: session.fakeLeadId,
      name: input.contactName ?? 'Cliente de prueba',
      phone: null,
      status: 'new',
      score: 0,
      preferences: {},
      tags: [],
    },
    conversation: {
      id: session.fakeConversationId,
      bot_paused: false,
      first_contact: session.messages.length === 0,
      privacy_notice_sent: privacyNotice !== null,
      messages: window,
    },
    memory: {
      summary: null,
      profile: session.profile,
      summarized_through: null,
      messages_total: session.messages.length,
      messages_not_in_window: session.messages.length - window.length,
    },
    context: {
      shown_property_ids: session.shownPropertyIds,
      shown_properties: session.shownProperties,
      media_sent: session.mediaSent,
    },
    appointments: [],
    ragContext: found?.context ?? null,
    inbound: {
      text: input.message,
      media_descriptions: [],
      sender_name: input.contactName ?? 'Cliente de prueba',
      phone: input.phone,
    },
  })
  // igual que el turno real: precarga solo lo seguro y la IA busca con la herramienta.
  const knowledge = turnKnowledge(found, request.assistant_config?.tools ?? [])
  applyTurnKnowledge(request, knowledge)
  const { rag } = knowledge
  // «pensando…» con el paso en vivo, solo para quien prueba (como en la Bandeja).
  const activity = scope.auth.userId
    ? startAssistantActivity(deps, {
        tenantId,
        conversationId: session.fakeConversationId,
        customer: null,
        testUserId: scope.auth.userId,
      })
    : null
  let outcome: AgentTurnOutcome
  try {
    outcome = await runAgentTurn(deps, request, {
      tenantId,
      leadId: session.fakeLeadId,
      conversationId: session.fakeConversationId,
      phone: input.phone,
      mode: 'test',
    })
    if (outcome.result?.reply_text) activity?.writing()
  } finally {
    void activity?.end()
  }
  // Sin IA configurada (503 del servicio): error claro, como el resto de integraciones.
  if (!outcome.result && /AI_NOT_CONFIGURED|\b503\b/.test(outcome.failure ?? '')) {
    throw notConfigured()
  }
  let result = outcome.result
  let filter: ReplyFilterResult | null = null
  if (result?.reply_text) {
    filter = await filterAgentReply(deps, {
      tenantId,
      leadId: session.fakeLeadId,
      config: assistant.config,
      text: result.reply_text,
      clientText: [
        ...session.messages.filter((m) => m.role === 'user').map((m) => m.content),
        input.message,
      ].join('\n'),
      leadPhones: [],
      leadEmails: [],
    })
    result = { ...result, reply_text: filter.text }
  }
  // «sin respuesta» lo decidió la IA: no es contingencia ni falla.
  const noReply = result?.skipped_reason === NO_REPLY_SKIP
  const fallback = !noReply && (!result || result.fallback || !result.reply_text.trim())
  // si la IA falla, al cliente real no se le envía nada; en la prueba se explica por qué.
  const aiFailure = classifyAiFailure(outcome)
  const response = aiFailure
    ? `(La IA no pudo responder; al cliente no se le enviaría nada.) ${aiFailure.summary}`
    : noReply
      ? '(Decidió no responder: al cliente no se le enviaría nada y el chat sigue activo.)'
      : result?.reply_text.trim()
        ? result.reply_text
        : fallbackText(deps, info)

  pushExchange(session, input.message, noReply ? null : response, now.toISOString())
  if (privacyNotice) session.noticeShown = true
  const cu = result?.context_update
  if (cu?.shown_property_ids) session.shownPropertyIds = cu.shown_property_ids
  if (cu?.shown_properties) session.shownProperties = cu.shown_properties
  if (cu?.media_sent) session.mediaSent = cu.media_sent
  const profile = result?.memory_update?.profile
  if (profile && typeof profile === 'object' && !Array.isArray(profile)) session.profile = profile

  await recordAiUsage(deps, {
    tenantId,
    source: 'test',
    leadId: null,
    conversationId: null,
    version: assistant.version,
    usage: result?.usage ?? null,
    tools: toolNames(result),
    durationMs: outcome.durationMs,
    outcome: usageOutcome(outcome),
    timezone: info.settings.timezone,
    occurredAt: now,
  })
  const turnTrace: AssistantTrace = {
    id: randomUUID(),
    createdAt: now.toISOString(),
    ...traceContent({
      outcome:
        aiFailure || noReply || result?.skipped_reason === 'bot_paused' ? 'no_reply' : 'replied',
      reason: aiFailure
        ? `No respondería: la IA falló (${aiFailure.summary}). En producción se escalaría a una persona.`
        : noReply && result
          ? noReplyTraceReason(noReplyMotive(result))
          : result?.skipped_reason === 'bot_paused'
            ? 'Decidió no responder y pausaría la conversación para que la atienda una persona.'
            : fallback
              ? 'Respondió vacío: en producción se enviaría el mensaje de contingencia y se escalaría.'
              : null,
      durationMs: outcome.durationMs,
      toolTrace: result?.tool_trace,
      reasoning: result?.reasoning ?? null,
    }),
  }
  return { response, privacyNotice, result, outcome, fallback, rag, filter, session, turnTrace }
}
