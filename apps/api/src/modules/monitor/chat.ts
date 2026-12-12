import type { MonitorChatInput, MonitorChatResult, MonitorTestPhone } from '@inmobiliaria/contracts'
import { AppError } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { runTestTurn, type TestChatDeps } from '../assistant/test-chat'
import { resetTestSession } from '../assistant/test-session'
import { resolveTestTarget } from '../assistant/test-target'

/*
 * Chat de prueba del monitor (`POST /v1/monitor/chat`, `/chat/reset`; solo admin).
 * Conversa con el MISMO agente que atiende WhatsApp:  usa la MISMA construcción del
 * turno que producción y que "Probar" del módulo del asistente (assistant/test-chat.ts), con la
 * versión PUBLICADA: bloque del asistente, RAG, herramientas por nodo, filtro de salida. Además:
 *  - no envía nada por WhatsApp ni guarda mensajes en el CRM;
 *  - el historial vive en memoria del proceso por tenant + teléfono de prueba y `/chat/reset` lo
 *    borra;
 *  - SEC-27 / el turno va firmado en MODO PRUEBA con un lead y una conversación FICTICIOS:
 *    la pasarela ejecuta las herramientas en una transacción que se deshace (`simulated: true`)
 *    y nunca toca ni crea un lead real.
 */

export type MonitorChatDeps = TestChatDeps

const keyOf = (phone: string) => `monitor:${phone}`

export function resetMonitorChat(tenantId: string, phone: MonitorTestPhone) {
  resetTestSession(tenantId, keyOf(phone))
  return { reset: true as const }
}

interface TraceEntry {
  name?: unknown
  success?: unknown
}

export async function monitorChat(
  deps: MonitorChatDeps,
  scope: Scope,
  input: MonitorChatInput,
): Promise<MonitorChatResult> {
  const assistant = await resolveTestTarget(deps, scope, 'published')
  const t = await runTestTurn(deps, scope, {
    sessionKey: keyOf(input.phone),
    phone: input.phone,
    assistant,
    message: input.message,
    contactName: input.contactName ?? 'Prueba del monitor',
  })
  if (!t.result) throw new AppError(502, 'UPSTREAM_ERROR', 'El servicio de IA no respondió')
  const result = t.result
  const trace = (Array.isArray(result.tool_trace) ? result.tool_trace : []) as TraceEntry[]
  const names = trace.map((e) => (typeof e.name === 'string' ? e.name : '')).filter(Boolean)
  const toolsOk = trace.filter((e) => e.success === true).length
  return {
    response: t.response,
    media: result.media.flatMap((m) =>
      m.urls.map((url) => ({
        url: deps.integrations.absoluteUrl(url),
        caption: null,
        mediaType: m.type,
      })),
    ),
    leadId: null,
    toolsUsed: names.length ? names : result.actions_performed,
    toolsOk,
    toolsFail: trace.length - toolsOk,
    durationMs: t.outcome.durationMs,
    historyCount: t.session.messages.length,
    botPaused: false,
  }
}
