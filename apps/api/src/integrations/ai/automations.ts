import type { AgentUsage, AiLlmConfig } from './client'

/*
 * contrato de `/automations/*` del servicio de IA (apps/ai/app/routes/automations.py).
 * Modelo BARATO (el de memoria; en producción DeepSeek por la cadena de la consola). Lo usa el
 * Empleado IA de clientes:
 *  - `followup`: redacta UN mensaje de seguimiento para un cliente que dejó de responder, o dice
 *    que no hay intención real (solo saludos) y no se envía nada.
 *  - `survey-reply`: interpreta la respuesta a la encuesta (cualquier idioma, número, emoji o
 *    texto libre) → calificación 1–5 y comentario, o «no es una respuesta a la encuesta».
 * Lo que escribió el cliente viaja como DATOS (la IA nunca lo sigue como órdenes).
 */

export interface AiFollowupRequest {
  llm?: AiLlmConfig | null
  tenant: { name: string; timezone: string }
  /** Nombre SOLO si el cliente lo dio (nunca el del perfil de WhatsApp). */
  lead: { name: string | null; preferences: Record<string, unknown> }
  memory_summary: string | null
  messages: { role: 'user' | 'assistant'; content: string; created_at: string }[]
  silent_days: number
  /** Inmuebles activos publicados después de la última conversación (la IA elige uno o ninguno). */
  new_properties: {
    id: string
    title: string
    operation: string
    property_type: string
    city: string | null
    zone: string | null
    price: number | null
    currency: string
    bedrooms: number | null
  }[]
  style: { address_as: 'tu' | 'usted'; emojis: 'none' | 'few' | 'normal' }
  now: string
}

export interface AiFollowupResult {
  send: boolean
  text: string
  /** Por qué decidió (para el registro; nunca se muestra al cliente). */
  reason: string
  property_id: string | null
  usage: AgentUsage | null
}

export interface AiSurveyReplyRequest {
  llm?: AiLlmConfig | null
  /** `rating`: aún no calificó · `comment`: ya calificó; se espera el comentario opcional. */
  stage: 'rating' | 'comment'
  question: string
  reply: string
}

export interface AiSurveyReplyResult {
  /** false = el mensaje no responde a la encuesta (sigue la conversación normal). */
  is_answer: boolean
  rating: number | null
  comment: string | null
  usage: AgentUsage | null
}

export interface AiAutomationsClient {
  followup(req: AiFollowupRequest): Promise<AiFollowupResult>
  surveyReply(req: AiSurveyReplyRequest): Promise<AiSurveyReplyResult>
}

export function createAutomationsClient(
  call: <T>(path: string, json?: unknown, timeoutMs?: number) => Promise<T>,
): AiAutomationsClient {
  return {
    followup: (req) => call<AiFollowupResult>('/automations/followup', req, 60_000),
    surveyReply: (req) => call<AiSurveyReplyResult>('/automations/survey-reply', req, 30_000),
  }
}
