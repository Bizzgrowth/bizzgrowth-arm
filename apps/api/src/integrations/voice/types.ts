/*
 * LLAMADAS DE WHATSAPP AL COPILOTO: interfaz del proveedor del AGENTE DE VOZ. El agente
 * (hoy ElevenLabs Agents con su canal de WhatsApp nativo) solo escucha y habla: identifica a quien
 * llama con su número de WhatsApp (variable de sistema `system__caller_id`), llama a las
 * herramientas de ESTE servidor y, al colgar, envía el webhook post-llamada firmado. Todo lo que el
 * servidor necesita del proveedor pasa por aquí, para poder cambiarlo (otro agente, puente propio
 * por SIP/WebRTC) sin tocar el módulo `copilot-voice`. Diseño: docs/arquitectura/COPILOTO.md §9.
 */

export type VoiceAgentErrorCode =
  | 'invalid_key'
  | 'no_permission'
  | 'agent_not_found'
  | 'unavailable'

export class VoiceAgentError extends Error {
  constructor(public readonly code: VoiceAgentErrorCode) {
    super(code)
    this.name = 'VoiceAgentError'
  }
}

/** Línea de la conversación (lo que oyó el agente de la persona o lo que dijo él). */
export interface VoiceTurn {
  role: 'person' | 'agent'
  text: string
}

/** Lo que el proveedor cuenta al terminar la llamada (webhook post-llamada). */
export interface VoicePostCall {
  kind: 'transcript' | 'failed' | 'other'
  agentId: string | null
  conversationId: string | null
  /** Número (o identificador de WhatsApp) de quien llamó, si vino. */
  callerId: string | null
  durationSecs: number | null
  startedAt: Date | null
  transcript: VoiceTurn[]
}

export interface VoiceAgentProvider {
  readonly kind: 'elevenlabs' | 'fake'
  /** «Probar»: la clave sirve y el agente existe (devuelve su nombre). */
  checkAgent(apiKey: string, agentId: string): Promise<{ name: string | null }>
  /** Firma del webhook post-llamada (cabecera del proveedor), con tolerancia de tiempo. */
  verifyPostCall(rawBody: string, header: string | undefined, secret: string, now: Date): boolean
  parsePostCall(body: unknown): VoicePostCall
  /** Historial de la conversación que el agente envía a una herramienta (variable de sistema). */
  parseHistory(raw: unknown): VoiceTurn[]
}
