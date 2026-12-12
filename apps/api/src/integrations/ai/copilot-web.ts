import type { AgentUsage, AiLlmConfig } from './client'

/*
 * contrato de `/copilot/web-answer` del servicio de IA (apps/ai/app/copilot_web_schemas.py).
 * Solo lo usa la búsqueda en internet del copiloto del EQUIPO (nunca el Empleado IA de clientes):
 * la API ya buscó en el SearXNG propio y descargó las páginas con la protección anti-SSRF; el texto
 * de las fuentes viaja como DATO no confiable (el servicio lo encierra entre marcas fijas).
 */

export interface AiWebSource {
  n: number
  url: string
  domain: string
  title: string
  snippet: string
  /** Texto limpio de la página (vacío = solo el resumen del buscador). */
  text: string
}

export interface AiWebAnswerRequest {
  question: string
  query: string
  tenant_name: string
  now: string
  sources: AiWebSource[]
  /** Cadena de texto configurada en la consola (en producción, DeepSeek primero). */
  llm: AiLlmConfig | null
}

export interface AiWebAnswerResult {
  text: string
  /** true = la IA no respondió (la API dice «no pude», sin inventar). */
  fallback: boolean
  usage?: AgentUsage | null
}

export interface AiWebClient {
  answer(req: AiWebAnswerRequest): Promise<AiWebAnswerResult>
}

export function createWebClient(
  call: <T>(path: string, json?: unknown, timeoutMs?: number) => Promise<T>,
): AiWebClient {
  return { answer: (req) => call<AiWebAnswerResult>('/copilot/web-answer', req, 60_000) }
}
