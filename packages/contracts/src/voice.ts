import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * Respuestas por VOZ del Empleado IA (ElevenLabs, clave del cliente).
 *   GET  /v1/assistant/voice          → AssistantVoiceState (ajustes + estado del conector)
 *   PUT  /v1/assistant/voice          AssistantVoiceConfig → AssistantVoiceState
 *   GET  /v1/assistant/voice/catalog  → VoiceCatalog (plan, saldo y voces de la cuenta)
 * El conector (la clave) vive en Integraciones (`elevenlabs`); aquí solo los ajustes de uso.
 * La clave nunca se devuelve: solo «configurada» y sus últimos 4 caracteres.
 */

export const VOICE_MODELS = ['economico', 'natural'] as const
export type VoiceModel = (typeof VOICE_MODELS)[number]
/** Modelo de ElevenLabs de cada opción (documentación: elevenlabs.io/docs/overview/models). */
export const VOICE_MODEL_IDS: Record<VoiceModel, string> = {
  economico: 'eleven_flash_v2_5',
  natural: 'eleven_multilingual_v2',
}
export const VOICE_MODEL_LABELS: Record<VoiceModel, string> = {
  economico: 'Económico (rápido, menos créditos)',
  natural: 'Natural (más expresivo)',
}

export const VOICE_ASSIGNMENTS = ['shared', 'per_chat'] as const
export type VoiceAssignment = (typeof VOICE_ASSIGNMENTS)[number]
export const VOICE_ASSIGNMENT_LABELS: Record<VoiceAssignment, string> = {
  shared: 'Una voz para todos',
  per_chat: 'Una voz por chat (fija para cada cliente)',
}

export const VOICE_TRIGGERS = ['off', 'on_audio', 'percent', 'always'] as const
export type VoiceTrigger = (typeof VOICE_TRIGGERS)[number]
export const VOICE_TRIGGER_LABELS: Record<VoiceTrigger, string> = {
  off: 'Apagado (solo texto)',
  on_audio: 'Responder con audio cuando el cliente manda audio',
  percent: 'Un porcentaje de las respuestas',
  always: 'Siempre que se pueda',
}

export const VOICE_GENDERS = ['female', 'male', 'unknown'] as const
export type VoiceGender = (typeof VOICE_GENDERS)[number]

export const voiceChoiceSchema = z.object({
  voice_id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  gender: z.enum(VOICE_GENDERS).default('unknown'),
  accent: z.string().trim().max(60).nullable().default(null),
  preview_url: z.string().url().max(500).nullable().default(null),
})
export type VoiceChoice = z.infer<typeof voiceChoiceSchema>

export const VOICE_MAX_GROUP = 20
export const VOICE_MAX_CHARS_LIMIT = 1000

export const assistantVoiceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  model: z.enum(VOICE_MODELS).default('economico'),
  voices: z.array(voiceChoiceSchema).max(VOICE_MAX_GROUP).default([]),
  assignment: z.enum(VOICE_ASSIGNMENTS).default('per_chat'),
  trigger: z.enum(VOICE_TRIGGERS).default('on_audio'),
  percent: z.number().int().min(1).max(100).default(50),
  /** Largo máximo (caracteres) de lo que se habla en un audio; el resto va en texto. */
  max_chars: z.number().int().min(50).max(VOICE_MAX_CHARS_LIMIT).default(400),
})
export type AssistantVoiceConfig = z.infer<typeof assistantVoiceConfigSchema>

export const assistantVoiceStateSchema = z.object({
  config: assistantVoiceConfigSchema,
  /** Hay clave de ElevenLabs guardada y la integración está habilitada. */
  connected: z.boolean(),
  keyLast4: z.string().nullable(),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type AssistantVoiceState = z.infer<typeof assistantVoiceStateSchema>

export const voiceCatalogSchema = z.object({
  plan: z.object({
    tier: z.string(),
    status: z.string(),
    creditsUsed: z.number().int().nonnegative(),
    creditsLimit: z.number().int().nonnegative(),
    creditsLeft: z.number().int(),
    resetsAt: isoDateTimeSchema.nullable(),
  }),
  voices: z.array(voiceChoiceSchema),
})
export type VoiceCatalog = z.infer<typeof voiceCatalogSchema>

/** Lo que devuelve el chat de pruebas cuando la respuesta salió (o saldría) por voz. */
export const assistantTestVoiceSchema = z.object({
  status: z.enum(['spoken', 'text_only', 'off', 'no_key', 'error']),
  /** Audio (data URI) para el reproductor; solo con `spoken`. */
  audio: z.string().nullable(),
  mime: z.string().nullable(),
  voiceName: z.string().nullable(),
  /** Lo que dice el audio. */
  transcript: z.string().nullable(),
  /** Lo que iría en texto aparte (listas, enlaces, precios…). */
  textRest: z.string().nullable(),
  message: z.string(),
})
export type AssistantTestVoice = z.infer<typeof assistantTestVoiceSchema>
