import type {
  AssistantSearchTestInput,
  AssistantSearchTestResult,
  AssistantTestChatInput,
  AssistantTestChatResult,
} from '@inmobiliaria/contracts'
import { AppError } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { testVoiceReply } from '../voice/test-voice'
import { retrieveKnowledge } from './knowledge'
import { runTestTurn, type TestChatDeps } from './test-chat'
import { resetTestSession } from './test-session'
import { resolveTestTarget } from './test-target'

/*
 * Servicios de "Probar" del módulo del asistente (`/v1/assistant/test-chat`, `/reset` y
 * `/knowledge/search-test`; `assistant:configure`). La sesión de prueba es POR ADMINISTRADOR
 * (dos admins de la misma inmobiliaria no se mezclan las conversaciones).
 */

const sessionKey = (scope: Scope) => `assistant:${scope.auth.userId ?? 'sin-usuario'}`
/** Teléfono del turno de prueba: nunca un número real (no es E.164). */
const TEST_PHONE = '+test_assistant'

interface TraceEntry {
  name?: unknown
  success?: unknown
  duration_ms?: unknown
  summary?: unknown
}

export async function testChat(
  deps: TestChatDeps,
  scope: Scope,
  input: AssistantTestChatInput,
): Promise<AssistantTestChatResult> {
  const assistant = await resolveTestTarget(deps, scope, input.config)
  const t = await runTestTurn(deps, scope, {
    sessionKey: sessionKey(scope),
    phone: TEST_PHONE,
    assistant,
    message: input.message,
    ...(input.contactName ? { contactName: input.contactName } : {}),
    ...(input.profile ? { profile: input.profile } : {}),
  })
  const r = t.result
  const trace = (Array.isArray(r?.tool_trace) ? r.tool_trace : []) as TraceEntry[]
  const u = r?.usage
  const warnings = [...(r?.warnings ?? [])]
  if (t.outcome.failure) {
    warnings.push(
      t.outcome.timedOut
        ? 'La IA no respondió a tiempo: en producción se habría enviado el mensaje de contingencia'
        : `La IA no pudo responder: ${t.outcome.failure}`,
    )
  }
  // la respuesta de voz (si hay voz configurada y la respuesta es una respuesta real).
  const voice =
    !t.fallback && r?.reply_text?.trim()
      ? await testVoiceReply(deps, scope, {
          session: t.session,
          text: t.response,
          force: input.forceVoice === true,
        })
      : null
  const docs = [...new Set((t.rag?.chunks ?? []).filter((c) => c.used).map((c) => c.documentName))]
  return {
    response: t.response,
    privacyNotice: t.privacyNotice,
    media: (r?.media ?? []).flatMap((m) =>
      m.urls.map((url) => ({ url: deps.integrations.absoluteUrl(url), mediaType: m.type })),
    ),
    fallback: t.fallback,
    voice,
    trace: {
      version: assistant.version,
      simulated: true,
      tools: trace
        .filter((e) => typeof e.name === 'string' && e.name)
        .map((e) => ({
          name: String(e.name),
          success: e.success === true,
          durationMs:
            typeof e.duration_ms === 'number' && e.duration_ms >= 0
              ? Math.round(e.duration_ms)
              : null,
          summary: typeof e.summary === 'string' ? e.summary.slice(0, 500) : null,
        })),
      rag: {
        chunks: t.rag?.chunks.filter((c) => c.used).length ?? 0,
        bestScore: t.rag?.chunks[0]?.similarity ?? null,
        documents: docs,
      },
      filter: {
        masked: (t.filter?.findings.length ?? 0) - (t.filter?.blockedSentences ?? 0),
        kinds: [...new Set((t.filter?.findings ?? []).map((f) => f.kind))],
        blockedSentences: t.filter?.blockedSentences ?? 0,
      },
      usage: u
        ? {
            model: u.model ?? '',
            tokensIn: u.tokens_in ?? 0,
            tokensOut: u.tokens_out ?? 0,
            tokensThought: u.tokens_thought ?? 0,
            tokensCached: u.tokens_cached ?? 0,
            rounds: u.rounds ?? 0,
            toolCalls: u.tool_calls ?? trace.length,
            deadlineHit: u.deadline_hit === true,
          }
        : null,
      wouldEscalate: t.fallback,
      warnings,
      durationMs: t.outcome.durationMs,
    },
    historyCount: t.session.messages.length,
    turnTrace: t.turnTrace,
  }
}

export function resetTestChat(scope: Scope): { reset: true } {
  resetTestSession(scope.auth.tenant.id, sessionKey(scope))
  return { reset: true }
}

export async function searchTest(
  deps: TestChatDeps,
  scope: Scope,
  input: AssistantSearchTestInput,
): Promise<AssistantSearchTestResult> {
  if (!deps.integrations.ai.configured) {
    throw new AppError(503, 'INTEGRATION_NOT_CONFIGURED', 'La IA no está configurada')
  }
  const assistant = await resolveTestTarget(deps, scope, input.config)
  const node = assistant.config.nodes.knowledge
  // La búsqueda de producción, con la configuración elegida, dentro de la sesión del admin.
  const r = await retrieveKnowledge(
    { ai: deps.integrations.ai, run: (fn) => scope.db.read(fn) },
    scope.auth.tenant.id,
    input.query,
    { ...node, enabled: true },
  )
  return {
    enabled: node.enabled,
    threshold: r.threshold,
    topK: r.topK,
    maxContextChars: r.maxContextChars,
    results: r.chunks,
    usedChars: r.usedChars,
  }
}
