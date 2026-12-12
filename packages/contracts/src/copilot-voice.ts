import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * COPILOTO POR LLAMADA DE WHATSAPP (solo el equipo, nunca clientes). Diseño y fuentes en
 * docs/arquitectura/COPILOTO.md §9. Resumen: un número de WhatsApp Business en la API OFICIAL
 * (Cloud API, con llamadas) conectado a un agente de ElevenLabs (canal WhatsApp nativo). El agente
 * solo habla; lo que se consulta o se cambia lo hace ESTE servidor con el núcleo del copiloto de
 * texto (mismos permisos, misma propuesta y el «sí» hablado verificado en la transcripción).
 *
 * Panel (Configuración › Notificaciones › Copiloto del equipo › «Llamadas de voz», `settings:manage`):
 *   GET  /v1/tenant/copilot/voice                    → CopilotVoiceState
 *   PUT  /v1/tenant/copilot/voice                    CopilotVoiceInput → CopilotVoiceState
 *   POST /v1/tenant/copilot/voice/test               → CopilotVoiceTest («Probar»)
 *   POST /v1/tenant/copilot/voice/tool-secret        → CopilotVoiceSecret (se ve UNA vez)
 *   PUT  /v1/tenant/copilot/voice/members/:id/pin    CopilotVoicePinInput → CopilotVoicePin (UNA vez)
 *   DELETE /v1/tenant/copilot/voice/members/:id/pin  → CopilotVoiceState
 */

/** Tope de minutos al mes por defecto y límites del formulario. */
export const COPILOT_VOICE_DEFAULTS = {
  monthlyMinutes: 300,
  maxCallMinutes: 15,
  warnPercent: 80,
} as const

/** Antifuerza bruta del PIN: 3 intentos fallidos seguidos → bloqueado 15 minutos. */
export const COPILOT_VOICE_PIN = { attempts: 3, lockMinutes: 15 } as const

/** Lo que falta para que las llamadas funcionen (el panel lo explica paso a paso). */
export const COPILOT_VOICE_MISSING = [
  'elevenlabs_key',
  'agent_id',
  'phone_number_id',
  'tool_secret',
  'post_call_secret',
  'copilot_off',
  'no_pins',
] as const
export type CopilotVoiceMissing = (typeof COPILOT_VOICE_MISSING)[number]

/** PIN personal: 4 a 6 dígitos, sin secuencias ni repeticiones obvias (1234, 0000, 9876…). */
export const isWeakVoicePin = (pin: string) => {
  if (/^(\d)\1+$/.test(pin)) return true
  const d = [...pin].map(Number)
  const up = d.every((n, i) => i === 0 || n === ((d[i - 1] ?? 0) + 1) % 10)
  const down = d.every((n, i) => i === 0 || n === ((d[i - 1] ?? 0) + 9) % 10)
  return up || down
}

export const copilotVoicePinInputSchema = z.strictObject({
  /** Sin PIN = el servidor genera uno al azar de 6 dígitos (recomendado). */
  pin: z
    .string()
    .regex(/^\d{4,6}$/, 'El PIN debe tener de 4 a 6 dígitos')
    .refine((p) => !isWeakVoicePin(p), 'Ese PIN es muy fácil de adivinar: elige otro')
    .optional(),
})
export type CopilotVoicePinInput = z.infer<typeof copilotVoicePinInputSchema>

export const copilotVoicePinSchema = z.object({
  memberId: uuidSchema,
  memberName: z.string(),
  /** El PIN en claro: solo viaja en esta respuesta (en la base queda su HMAC). */
  pin: z.string().regex(/^\d{4,6}$/),
})
export type CopilotVoicePin = z.infer<typeof copilotVoicePinSchema>

const agentIdSchema = z
  .string()
  .trim()
  .regex(/^[\w-]{6,80}$/, 'El ID del agente de ElevenLabs no es válido (agent_…)')
const phoneNumberIdSchema = z
  .string()
  .trim()
  .regex(/^\d{5,30}$/, 'El ID del número de WhatsApp (phone_number_id) son solo dígitos')
const displayNumberSchema = z
  .string()
  .trim()
  .regex(/^\+\d{8,15}$/, 'Escribe el número con el indicativo, p. ej. +573001234567')

export const copilotVoiceInputSchema = z.strictObject({
  enabled: z.boolean(),
  agentId: agentIdSchema.nullable(),
  /** `phone_number_id` del número de WhatsApp (API oficial) que recibe las llamadas. */
  phoneNumberId: phoneNumberIdSchema.nullable(),
  /** El mismo número en formato +57… (para decirle al equipo a dónde llamar). */
  displayNumber: displayNumberSchema.nullable(),
  monthlyMinutes: z.number().int().min(0).max(100_000),
  maxCallMinutes: z.number().int().min(1).max(60),
  warnPercent: z.number().int().min(50).max(95),
  /** La línea por QR rechaza toda llamada; a una persona del equipo además le escribe. */
  rejectQrCalls: z.boolean(),
  /**
   * Secreto HMAC del webhook «post-llamada» de ElevenLabs (`ElevenLabs-Signature`). Solo se
   * escribe: ausente = se conserva, null = se borra.
   */
  postCallSecret: z.string().trim().min(8).max(300).nullable().optional(),
})
export type CopilotVoiceInput = z.infer<typeof copilotVoiceInputSchema>

export const copilotVoicePersonSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  /** Celular enmascarado (+57 300 ••• 4567) o null (solo LID: no puede llamar). */
  phone: z.string().nullable(),
  /** Encendida, con WhatsApp reconocido y con celular: puede llamar si tiene PIN. */
  canCall: z.boolean(),
  pin: z.enum(['none', 'set', 'locked']),
  lockedUntil: isoDateTimeSchema.nullable(),
})
export type CopilotVoicePerson = z.infer<typeof copilotVoicePersonSchema>

export const copilotVoiceStateSchema = z.object({
  enabled: z.boolean(),
  agentId: z.string().nullable(),
  phoneNumberId: z.string().nullable(),
  displayNumber: z.string().nullable(),
  monthlyMinutes: z.number().int(),
  maxCallMinutes: z.number().int(),
  warnPercent: z.number().int(),
  rejectQrCalls: z.boolean(),
  /** Clave de ElevenLabs (Configuración › Integraciones): conectada y sus 4 últimos. */
  elevenLabs: z.object({ connected: z.boolean(), keyLast4: z.string().nullable() }),
  toolSecretSet: z.boolean(),
  postCallSecretSet: z.boolean(),
  /** URLs que se pegan en ElevenLabs (null si aún no hay configuración guardada). */
  urls: z.object({ init: z.string(), tools: z.string(), postCall: z.string() }).nullable(),
  /** Consumo del mes (zona de la inmobiliaria). */
  usage: z.object({
    month: z.string().regex(/^\d{4}-\d{2}$/),
    usedSeconds: z.number().int().nonnegative(),
    calls: z.number().int().nonnegative(),
  }),
  /** Encendido + todo lo necesario: las llamadas se atienden. */
  ready: z.boolean(),
  missing: z.array(z.enum(COPILOT_VOICE_MISSING)),
  lastTest: z.object({ at: isoDateTimeSchema, ok: z.boolean(), message: z.string() }).nullable(),
  people: z.array(copilotVoicePersonSchema),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type CopilotVoiceState = z.infer<typeof copilotVoiceStateSchema>

export const copilotVoiceTestSchema = z.object({
  ok: z.boolean(),
  /** Mensaje para el administrador (sin detalles internos del proveedor). */
  message: z.string(),
  agentName: z.string().nullable(),
})
export type CopilotVoiceTest = z.infer<typeof copilotVoiceTestSchema>

export const copilotVoiceSecretSchema = z.object({
  /** Se pega en ElevenLabs como secreto (cabecera `x-copilot-voice-secret`); se ve una vez. */
  secret: z.string().min(32),
  header: z.literal('x-copilot-voice-secret'),
})
export type CopilotVoiceSecret = z.infer<typeof copilotVoiceSecretSchema>

/** Estados de una llamada (`copilot_voice_calls.status`). */
export const COPILOT_VOICE_CALL_STATUSES = ['pin_pending', 'active', 'rejected', 'ended'] as const
export type CopilotVoiceCallStatus = (typeof COPILOT_VOICE_CALL_STATUSES)[number]

/** Por qué no se atendió (sin datos personales). */
export const COPILOT_VOICE_REJECT_REASONS = [
  'unknown_caller',
  'excluded',
  'not_recognized',
  'calls_off',
  'copilot_off',
  'no_pin',
  'pin_failed',
  'pin_locked',
  'minutes_cap',
  'call_too_long',
] as const
export type CopilotVoiceRejectReason = (typeof COPILOT_VOICE_REJECT_REASONS)[number]

/** tarjeta de una llamada en el hilo de la persona (Bandeja › Copiloto). */
export const copilotCallViewSchema = z.object({
  status: z.enum(COPILOT_VOICE_CALL_STATUSES),
  reason: z.enum(COPILOT_VOICE_REJECT_REASONS).nullable(),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable(),
  durationSecs: z.number().int().nonnegative().nullable(),
  pinVerified: z.boolean(),
  /** Pedidos atendidos en la llamada (consultas y cambios). */
  requests: z.number().int().nonnegative(),
  /** Transcripción (los dígitos del PIN, tachados); null si ElevenLabs no la envió. */
  transcript: z
    .array(z.object({ role: z.enum(['person', 'copilot']), text: z.string() }))
    .nullable(),
  summarySent: z.boolean(),
})
export type CopilotCallView = z.infer<typeof copilotCallViewSchema>
