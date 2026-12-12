import type {
  AssistantStep,
  AssistantTestChatResult,
  AssistantTrace,
} from '@inmobiliaria/contracts'
import { delay } from 'msw'
import { demoOn, emitMockEvent } from './assistant-activity'
import { mockId, nowIso } from './crm-seed'
import { mockSessionUser } from './shared-b'

/*
 * el chat de prueba del Empleado IA emite su progreso como la API
 * (`assistant.test_activity` al admin que prueba) y devuelve la traza plegable.
 */

const STEP_OF: Record<string, AssistantStep> = {
  buscar_propiedades: 'search_properties',
  ver_propiedad: 'search_properties',
  crear_escalacion: 'escalate',
  pausar_conversacion: 'escalate',
  consultar_disponibilidad: 'check_agenda',
  solicitar_cita: 'book_appointment',
  reprogramar_cita: 'book_appointment',
  cancelar_cita: 'update_appointment',
  actualizar_lead: 'save_lead',
  info_inmobiliaria: 'tenant_info',
  consultar_historial: 'read_history',
  enviar_media: 'prepare_media',
}

/** Pensando → un paso por herramienta → escribiendo → fin (≈0,9 s; 2,5 s por paso en demos). */
export async function playTestActivity(tools: string[]) {
  const userId = mockSessionUser()?.id
  const wait = demoOn() ? 2500 : 900 / (tools.length + 2)
  const emit = (state: 'thinking' | 'composing' | 'paused', step?: AssistantStep) => {
    if (userId)
      emitMockEvent('assistant.test_activity', { userId, state, ...(step ? { step } : {}) })
  }
  emit('thinking')
  await delay(wait)
  for (const tool of tools) {
    emit('thinking', STEP_OF[tool])
    await delay(wait)
  }
  emit('composing')
  await delay(wait)
  emit('paused')
}

export function mockTurnTrace(
  reply: Pick<AssistantTestChatResult, 'trace' | 'fallback'>,
): AssistantTrace {
  const tools = reply.trace.tools
  const escalates = tools.some((t) => t.name === 'pausar_conversacion')
  return {
    id: mockId(),
    outcome: escalates ? 'no_reply' : 'replied',
    reason: escalates
      ? 'Decidió no responder y pausaría la conversación para que la atienda una persona.'
      : null,
    durationMs: reply.trace.durationMs,
    steps: tools.map((t) => ({
      tool: t.name,
      step: STEP_OF[t.name] ?? null,
      ok: t.success,
      ms: t.durationMs ?? 0,
      summary: (t.summary ?? '').slice(0, 200),
    })),
    reasoning: tools.length
      ? 'Leo lo que pide el cliente, reviso qué herramienta necesito y respondo corto, con una pregunta para seguir.'
      : null,
    createdAt: nowIso(),
  }
}
