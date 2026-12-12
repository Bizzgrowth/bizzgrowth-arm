import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { messageSchema } from './conversations'
import { messageRevisionSchema } from './message-media'
import { REPLY_SUGGEST_DAILY, VOICE_SUMMARY_SECONDS } from './reply-suggest'

/*
 * Acciones sobre mensajes de la Bandeja (CANALES-Y-BANDEJA.md §14). Rutas:
 *   GET    /v1/inbox/media-settings                                → InboxMediaSettingsView (conversations:read)
 *   GET    /v1/inbox/starred                                 → StarredPage (mis destacados)
 *   POST   /v1/conversations/:id/attachments  (multipart: file, caption?, voice?, replyToId?)
 *                                                            → 201 Message (conversations:write)
 *   PATCH  /v1/conversations/:id/messages/:messageId         EditMessageInput → Message
 *   DELETE /v1/conversations/:id/messages/:messageId?for=me|everyone → Message
 *   POST   /v1/conversations/:id/messages/:messageId/restore → Message (conversations:moderate)
 *   GET    /v1/conversations/:id/messages/:messageId/revisions → { items } (conversations:moderate)
 *   PUT    /v1/conversations/:id/messages/:messageId/reaction ReactionInput → Message
 *   PUT    /v1/conversations/:id/messages/:messageId/star    StarInput → { starred } (read)
 *   POST   /v1/conversations/:id/messages/:messageId/forward ForwardInput → { items: Message[] }
 *   GET    /v1/conversations/:id/messages/:messageId/link-preview → Message (read)
 * Trazabilidad (§15):
 *   POST   /v1/conversations/:id/messages/:messageId/retry   → Message (reintenta un `failed`)
 *   POST   /v1/conversations/:id/typing   → { sent } («escribiendo…» al cliente, WhatsApp)
 * Lo que la vía no permite → 422 UNSUPPORTED_BY_PROVIDER con la explicación de
 * `messaging-capabilities.ts`; fuera del plazo de WhatsApp → 409 OUTSIDE_EDIT_WINDOW.
 */

/** Quién puede «eliminar para todos» (Configuración › Bandeja). */
export const DELETE_FOR_EVERYONE_POLICIES = ['admins', 'author_and_admins', 'team'] as const
export type DeleteForEveryonePolicy = (typeof DELETE_FOR_EVERYONE_POLICIES)[number]

/** quién ve el contenido de lo eliminado u oculto (`team` incluye solo lectura). */
export const DELETED_CONTENT_VISIBILITY = ['team', 'writers', 'admins'] as const
export type DeletedContentVisibility = (typeof DELETED_CONTENT_VISIBILITY)[number]

/** límites de `assistant_resume_max_hours` (Configuración › Bandeja). */
export const ASSISTANT_RESUME_HOURS = { min: 1, max: 168, default: 24 } as const

/** horas sin mensajes para marcar un chat «Cerrada» (Configuración › Bandeja). */
export const STALE_CONVERSATION_HOURS = { min: 1, max: 720, default: 24 } as const

/**
 * valores por defecto y límites de lo que el Empleado IA procesa de los adjuntos de los
 * clientes (Configuración › Bandeja). 16 MB es el tope de WhatsApp para audio y documentos.
 */
export const AI_MEDIA_DEFAULTS = {
  understanding: true,
  maxMb: 16,
  audioMinutes: 5,
  documentPages: 10,
  showTranscripts: true,
} as const
/**
 * quién transcribe las notas de voz de los clientes (Configuración › Bandeja).
 *   own       Propio (gratis): la transcripción del servidor y, si falla, los proveedores de IA.
 *   own_only  Solo propio: el audio nunca sale del servidor (si falla, «¿me lo escribes?»).
 *   cloud     Proveedores de IA: la cadena de la plataforma (con costo por audio).
 */
export const AI_TRANSCRIPTION_PROVIDERS = ['own', 'own_only', 'cloud'] as const
export type AiTranscriptionProvider = (typeof AI_TRANSCRIPTION_PROVIDERS)[number]
export const AI_TRANSCRIPTION_PROVIDER_LABELS: Record<AiTranscriptionProvider, string> = {
  own: 'Propio (gratis)',
  own_only: 'Solo propio',
  cloud: 'Proveedores de IA',
}

export const AI_MEDIA_LIMITS = {
  mb: { min: 1, max: 25 },
  audioMinutes: { min: 1, max: 15 },
  documentPages: { min: 1, max: 50 },
} as const

/** `tenants.settings.inbox` (editable por el admin en Configuración › Bandeja). */
export const inboxMediaSettingsSchema = z.object({
  /** Tope propio de los adjuntos que envía el equipo (MB). La vía puede imponer uno menor. */
  max_attachment_mb: z.number().int().min(1).max(100).default(16),
  /** Las fotos se muestran solas; si no, se ve «Ver foto». Los videos NUNCA se cargan solos. */
  auto_load_images: z.boolean().default(true),
  delete_for_everyone: z.enum(DELETE_FOR_EVERYONE_POLICIES).default('author_and_admins'),
  /** Tiempo máximo de una nota de voz grabada desde el CRM (minutos). */
  max_recording_minutes: z.number().int().min(1).max(30).default(15),
  /**
   * quién ve el CONTENIDO de lo eliminado (por el cliente, desde el celular o el CRM) y de
   * lo oculto «para mí». Por defecto todo el equipo; el resto ve la marca.
   */
  deleted_content_visibility: z.enum(DELETED_CONTENT_VISIBILITY).default('team'),
  /** quién puede «Eliminar para mí» (ocultar en el CRM). */
  hide_for_me: z.enum(DELETE_FOR_EVERYONE_POLICIES).default('team'),
  /** el cliente ve «escribiendo…» mientras el asesor escribe (solo WhatsApp por QR). */
  share_typing: z.boolean().default(true),
  /**
   * el cliente ve «escribiendo…» mientras el Empleado IA prepara la respuesta (WhatsApp por
   * QR, API de Meta al marcar leído, Instagram y Messenger). En el CRM se ve siempre.
   */
  assistant_typing: z.boolean().default(true),
  /**
   * al devolverle el chat al Empleado IA, responde lo que el cliente dejó pendiente solo si
   * su último mensaje tiene menos de estas horas (si no, espera a que vuelva a escribir).
   */
  assistant_resume_max_hours: z
    .number()
    .int()
    .min(ASSISTANT_RESUME_HOURS.min)
    .max(ASSISTANT_RESUME_HOURS.max)
    .default(ASSISTANT_RESUME_HOURS.default),
  /**
   * horas sin mensajes para marcar el chat como «Cerrada». Solo es una marca: el chat sigue
   * en la Bandeja y se reabre solo cuando el cliente (o el equipo) escribe.
   */
  stale_conversation_hours: z
    .number()
    .int()
    .min(STALE_CONVERSATION_HOURS.min)
    .max(STALE_CONVERSATION_HOURS.max)
    .default(STALE_CONVERSATION_HOURS.default),
  /**
   * el Empleado IA entiende lo que mandan los clientes (notas de voz, fotos, capturas, PDF).
   * Apagado, el archivo se guarda para el equipo y el cliente recibe un «¿me lo escribes?».
   */
  ai_media_understanding: z.boolean().default(AI_MEDIA_DEFAULTS.understanding),
  /** tamaño máximo (MB) de un archivo que se manda a la IA (costo). Lo demás se guarda igual. */
  ai_media_max_mb: z
    .number()
    .int()
    .min(AI_MEDIA_LIMITS.mb.min)
    .max(AI_MEDIA_LIMITS.mb.max)
    .default(AI_MEDIA_DEFAULTS.maxMb),
  /** duración máxima (minutos) de un audio que se transcribe. */
  ai_audio_max_minutes: z
    .number()
    .int()
    .min(AI_MEDIA_LIMITS.audioMinutes.min)
    .max(AI_MEDIA_LIMITS.audioMinutes.max)
    .default(AI_MEDIA_DEFAULTS.audioMinutes),
  /** páginas de un documento que lee la IA (las primeras; el resto no se envía). */
  ai_document_max_pages: z
    .number()
    .int()
    .min(AI_MEDIA_LIMITS.documentPages.min)
    .max(AI_MEDIA_LIMITS.documentPages.max)
    .default(AI_MEDIA_DEFAULTS.documentPages),
  /** el equipo ve en la Bandeja la transcripción de los audios y lo que la IA entendió. */
  show_transcripts: z.boolean().default(AI_MEDIA_DEFAULTS.showTranscripts),
  /** quién transcribe las notas de voz (aplica en el siguiente audio). */
  ai_transcription_provider: z.enum(AI_TRANSCRIPTION_PROVIDERS).default('own'),
  /**
   * los grupos de WhatsApp donde está la línea se ven en la Bandeja (filtro «Grupos»). Efecto
   * inmediato: apagado, los mensajes nuevos de grupos no se guardan y el filtro no aparece.
   */
  show_groups: z.boolean().default(true),
  /**
   * al TOMAR un chat (o abrir uno tomado por ti) cuyo último mensaje es del cliente, la IA
   * prepara una respuesta sugerida sola. Apagado por defecto (gasta): queda solo el botón.
   */
  ai_reply_suggest_on_take: z.boolean().default(false),
  /** sugerencias por día para toda la inmobiliaria (botón + automáticas). */
  ai_reply_suggest_daily_limit: z
    .number()
    .int()
    .min(REPLY_SUGGEST_DAILY.min)
    .max(REPLY_SUGGEST_DAILY.max)
    .default(REPLY_SUGGEST_DAILY.default),
  /** desde cuántos segundos una nota de voz es «larga» y se resume. */
  voice_summary_min_seconds: z
    .number()
    .int()
    .min(VOICE_SUMMARY_SECONDS.min)
    .max(VOICE_SUMMARY_SECONDS.max)
    .default(VOICE_SUMMARY_SECONDS.default),
  /** el copiloto responde a una nota de voz larga del equipo con su resumen y pendientes. */
  voice_summary_team: z.boolean().default(true),
  /** resumen de las notas de voz largas de los CLIENTES junto a la transcripción (gasta). */
  voice_summary_clients: z.boolean().default(false),
})
export type InboxMediaSettings = z.infer<typeof inboxMediaSettingsSchema>

export const INBOX_MEDIA_SETTINGS_DEFAULTS: InboxMediaSettings = inboxMediaSettingsSchema.parse({})

export const inboxMediaSettingsViewSchema = z.object({ settings: inboxMediaSettingsSchema })
export type InboxMediaSettingsView = z.infer<typeof inboxMediaSettingsViewSchema>

export const editMessageSchema = z.strictObject({
  content: z.string().trim().min(1, 'Escribe el mensaje').max(4096),
})
export type EditMessageInput = z.infer<typeof editMessageSchema>

export const deleteMessageQuerySchema = z.object({
  for: z.enum(['me', 'everyone']).default('me'),
})
export type DeleteMessageQuery = z.infer<typeof deleteMessageQuerySchema>

export const reactionInputSchema = z.strictObject({
  /** Emoji (null = quitar mi reacción). */
  emoji: z.string().trim().min(1).max(16).nullable(),
})
export type ReactionInput = z.infer<typeof reactionInputSchema>

export const starInputSchema = z.strictObject({ starred: z.boolean() })
export type StarInput = z.infer<typeof starInputSchema>
export const starResultSchema = z.object({ messageId: uuidSchema, starred: z.boolean() })

export const forwardInputSchema = z.strictObject({
  conversationIds: z.array(uuidSchema).min(1, 'Elige al menos un chat').max(5, 'Máximo 5 chats'),
})
export type ForwardInput = z.infer<typeof forwardInputSchema>
export const forwardResultSchema = z.object({ items: z.array(messageSchema) })

export const messageRevisionsSchema = z.object({ items: z.array(messageRevisionSchema) })

export const starredItemSchema = z.object({
  message: messageSchema,
  conversationId: uuidSchema,
  leadId: uuidSchema,
  leadName: z.string().nullable(),
  starredAt: isoDateTimeSchema,
})
export type StarredItem = z.infer<typeof starredItemSchema>
export const starredQuerySchema = z.object({
  conversationId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export const starredPageSchema = z.object({ items: z.array(starredItemSchema) })
export type StarredPage = z.infer<typeof starredPageSchema>

/** Campos del multipart de `POST /v1/conversations/:id/attachments`. */
export const ATTACHMENT_FIELDS = ['file', 'caption', 'voice', 'replyToId', 'durationMs'] as const

/** el asesor escribe en el CRM → el cliente ve «escribiendo…» (WhatsApp; sin cuerpo). */
export const typingResultSchema = z.object({ sent: z.boolean() })
