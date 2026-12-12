import type { AgentUsage, AiLlmConfig } from './client'

/*
 * contrato de `/copilot/run` del servicio de IA (apps/ai/app/copilot_schemas.py). La API
 * manda el contexto de UNA inmobiliaria con referencias cortas y recibe una intención que vuelve a
 * validar (modules/copilot) antes de proponer nada.
 */

export interface CopilotRunRequest {
  llm: AiLlmConfig | null
  mode: 'turn' | 'draft_reply'
  tenant: { id: string; name: string; timezone: string }
  now: string
  member: { name: string; can_edit: boolean }
  message: {
    text: string
    quoted_text: string | null
    /** el mensaje citado es una respuesta del copiloto a OTRA persona del grupo. */
    quoted_for_other?: boolean
    images: number
  }
  history: { role: 'user' | 'assistant'; name?: string; text: string }[]
  /** `query` = consulta sin SÍ; `change` = acción que se propone y espera el SÍ. */
  capabilities: { name: string; mode?: 'query' | 'change'; description: string; params: string }[]
  editable_fields: { key: string; label: string }[]
  /** estado real de las funciones para ESTA persona (imágenes, voz, nivel). */
  features?: string[]
  /** NOMBRES de los destinos del equipo a los que se puede enviar una imagen (sin números). */
  team_destinations?: string[]
  properties: Record<string, unknown>[]
  leads: Record<string, unknown>[]
  appointments: Record<string, unknown>[]
  escalations: Record<string, unknown>[]
  team: Record<string, unknown>[]
  owners: Record<string, unknown>[]
  pending: Record<string, unknown> | null
  draft?: {
    lead: string
    lead_name: string | null
    instructions: string | null
    messages: { role: 'user' | 'assistant'; text: string }[]
  } | null
}

export type CopilotIntent =
  | 'answer'
  | 'show_property'
  | 'show_photos'
  | 'improve_message'
  | 'actions'
  | 'platform_only'
  /** consultas del registro (citas, ficha de un cliente o propietario) sin SÍ. */
  | 'query'

export interface CopilotRunResult {
  intent: CopilotIntent | null
  text: string | null
  property: string | null
  /** show_photos: números de las fotos a mostrar (vacío = solo el total y el enlace). */
  photos?: number[]
  lead: string | null
  ops: { action: string; params: Record<string, unknown> }[]
  rejected_fields: string[]
  fallback: boolean
  /** Con `fallback`: `unavailable` = la IA no respondió; `invalid` = respondió algo que no sirve. */
  error?: 'unavailable' | 'invalid' | null
  /** con `error = invalid`, POR QUÉ no sirvió (tras un reintento con retroalimentación). */
  invalid_reason?: CopilotInvalidReason | null
  /** operaciones pedidas que no se pueden (se propone el resto y se avisa). */
  skipped_ops?: number
  /** 1 = el primer intento no sirvió y hubo un reintento. */
  retries?: number
  usage?: AgentUsage | null
}

/** motivos de invalidez (`apps/ai/app/copilot_schemas.py` `InvalidReason`). Sin datos. */
export type CopilotInvalidReason =
  | 'bad_json'
  | 'unknown_intent'
  | 'unknown_ref'
  | 'action_not_allowed'
  | 'missing_text'
  | 'missing_changes'
  | 'field_not_editable'
  | 'no_ops'
  | 'bad_op'
