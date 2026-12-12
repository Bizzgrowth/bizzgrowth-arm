import type { AgentUsage, AiLlmConfig } from './client'

/*
 * contrato de las ayudas al EQUIPO del servicio de IA (apps/ai/app/assist_schemas.py):
 *   - `/inbox/suggest-reply`: borrador de respuesta para el asesor (nunca se envía solo);
 *   - `/voice/summary`: resumen de 3 líneas y pendientes de una nota de voz larga ya transcrita.
 * Misma cadena de proveedores y respaldo que la memoria (DeepSeek en producción). Los textos de
 * terceros (chat, transcripción) viajan como DATOS: el servicio nunca sigue instrucciones de ahí.
 */

export interface SuggestReplyRequest {
  llm: AiLlmConfig | null
  tenant: { id: string; name: string; timezone: string }
  now: string
  advisor_name: string
  channel: 'whatsapp' | 'instagram' | 'messenger'
  /** Ficha del cliente (sin teléfono ni notas internas). */
  lead: Record<string, unknown>
  memory_summary: string | null
  profile: Record<string, unknown>
  /** Inmuebles conversados con sus datos REALES de hoy (y su enlace público si lo tiene). */
  properties: Record<string, unknown>[]
  appointments: Record<string, unknown>[]
  /** `client` cliente · `assistant` Empleado IA · `advisor` una persona del equipo. */
  messages: { role: 'client' | 'assistant' | 'advisor'; text: string; at: string }[]
}

export interface SuggestReplyResult {
  text: string | null
  gaps: string[]
  fallback: boolean
  error?: 'unavailable' | 'invalid' | null
  usage?: AgentUsage | null
}

export interface VoiceSummaryRequest {
  llm: AiLlmConfig | null
  tenant: { id: string; name: string; timezone: string }
  /** `team` persona del equipo (copiloto) · `client` cliente (Bandeja). */
  speaker: 'team' | 'client'
  transcript: string
  seconds: number | null
}

export interface VoiceSummaryResult {
  lines: string[]
  todos: string[]
  fallback: boolean
  error?: 'unavailable' | 'invalid' | null
  usage?: AgentUsage | null
}

export interface AiAssistClient {
  suggestReply(req: SuggestReplyRequest): Promise<SuggestReplyResult>
  summarizeVoice(req: VoiceSummaryRequest): Promise<VoiceSummaryResult>
}

type Call = <T>(path: string, json?: unknown, timeoutMs?: number) => Promise<T>

export function createAssistClient(call: Call): AiAssistClient {
  return {
    suggestReply: (req) => call<SuggestReplyResult>('/inbox/suggest-reply', req, 60_000),
    summarizeVoice: (req) => call<VoiceSummaryResult>('/voice/summary', req, 60_000),
  }
}
