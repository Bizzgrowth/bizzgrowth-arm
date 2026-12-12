import { z } from 'zod'
import { isoDateTimeSchema, PAGE_SIZE_MAX, uuidSchema } from './common'
import { messageSchema } from './conversations'
import { CHANNEL_TYPES, CONVERSATION_STATUSES, MESSAGE_ROLES, WHATSAPP_PROVIDERS } from './enums'
import { inboxSpamSchema } from './spam'

/*
 * Bandeja de conversaciones (CANALES-Y-BANDEJA.md §6). Rutas (`modules/inbox/**`):
 *   GET  /v1/inbox                          InboxQuery → InboxPage (cursor `last_message_at`, `id`)
 *   GET  /v1/inbox/counts                   InboxCountsQuery → InboxCounts (tope 99)
 *   GET  /v1/inbox/:id                      → InboxItem (una fila: tiempo real sin recargar la lista)
 *   POST /v1/conversations/:id/read         → { conversationId, lastReadAt }
 *   POST /v1/conversations/:id/take         TakeConversationInput → InboxItem
 *   POST /v1/conversations/:id/ai-reply     → AiReplyResult («Responder con IA»)
 *   POST /v1/conversations/:id/release      → ReleaseConversationResult (InboxItem + assistantResume)
 *   POST /v1/conversations/:id/template     → { sent: true, message } (`retomar_conversacion`)
 *   POST /v1/conversations/:id/not-spam     → ReleaseConversationResult («No es spam»)
 * La respuesta humana sigue en `POST /v1/conversations/:id/messages` (conversations.ts) y ahora
 * respeta la ventana: fuera de ella responde 409 WINDOW_CLOSED (`details` = WindowClosedDetails)
 * o 409 PROACTIVE_LIMIT (anti-spam, `details` = ProactiveLimitDetails).
 * Permisos: leer y marcar leído `conversations:read`; tomar/soltar/plantilla/responder
 * `conversations:write`. El contacto del lead lleva la MISMA redacción por rol que `/v1/leads`.
 */

/**
 * `all` (por defecto) = todas las no archivadas ni eliminadas, cerradas incluidas: un chat
 * NUNCA sale de la Bandeja por inactividad. `open` = solo en curso; `closed` = solo las cerradas.
 */
export const INBOX_FILTER_STATUSES = ['all', 'open', 'closed'] as const
export const CONVERSATION_WINDOW_STATES = ['open', 'closing', 'closed'] as const
export type ConversationWindowState = (typeof CONVERSATION_WINDOW_STATES)[number]
/**
 * Qué puede hacer una PERSONA ahora (§6.4): `reply` texto libre; `reopen_text` (WhatsApp por QR
 * fuera de 24 h) UN mensaje hasta que el cliente responda; `reopen_template` (Meta/Twilio fuera de
 * 24 h) solo la plantilla `retomar_conversacion`; `wait` nada hasta que el cliente escriba
 * (reapertura ya enviada, el cliente nunca escribió por QR o Instagram/Messenger > 7 días).
 */
export const CONVERSATION_WINDOW_ACTIONS = [
  'reply',
  'reopen_text',
  'reopen_template',
  'wait',
] as const
export type ConversationWindowAction = (typeof CONVERSATION_WINDOW_ACTIONS)[number]
/** Horas antes del cierre en que la ventana pasa a `closing` ("se cierra en 2 h"). */
export const CONVERSATION_WINDOW_CLOSING_HOURS = 2

export const inboxQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(30),
  channel: z.enum(CHANNEL_TYPES).optional(),
  numberId: uuidSchema.optional(),
  bot: z.enum(['active', 'paused']).optional(),
  unread: z.enum(['true', 'false']).optional(),
  escalated: z.enum(['true', 'false']).optional(),
  mine: z.enum(['true', 'false']).optional(),
  status: z.enum(INBOX_FILTER_STATUSES).default('all'),
  q: z.string().trim().max(120).optional(),
  /** archivados por MÍ (por defecto se ocultan; vuelven solos si el cliente escribe). */
  archived: z.enum(['true', 'false']).optional(),
  /** contactos bloqueados. */
  blocked: z.enum(['true', 'false']).optional(),
  /** etiqueta. */
  labelId: uuidSchema.optional(),
  /**
   * «Sin respuesta» = chats con CONTACTOS (el equipo escribió primero y la persona aún no
   * responde; todavía no son leads).
   */
  contacts: z.enum(['true', 'false']).optional(),
  /**
   * «Spam» = el Empleado IA dejó de atenderlas por spam. Como los archivados, por defecto
   * se ocultan (salvo al buscar) y solo se ven con su filtro.
   */
  spam: z.enum(['true', 'false']).optional(),
})
export type InboxQuery = z.infer<typeof inboxQuerySchema>

export const inboxItemSchema = z.object({
  conversationId: uuidSchema,
  lead: z.object({
    id: uuidSchema,
    name: z.string().nullable(),
    /** Redactado por rol como en leads (read_only: enmascarado). */
    phone: z.string().nullable(),
    channelHandle: z.string().nullable(),
    channel: z.enum(CHANNEL_TYPES),
    assignedTo: uuidSchema.nullable(),
    /** aún no es lead (contacto que no ha respondido; «Contacto · aún no responde»). */
    isContact: z.boolean().default(false),
    /**
     * miniatura de la foto de perfil GUARDADA por nosotros (`/v1/inbox/:id/avatar?v=…`,
     * relativa a la API); null sin foto, sin procesar o si el rol ve los contactos enmascarados
     * (FIELD_POLICY: la API la anula, igual que el teléfono).
     */
    avatarUrl: z.string().nullable().default(null),
  }),
  lastMessage: z
    .object({
      preview: z.string(),
      role: z.enum(MESSAGE_ROLES),
      at: isoDateTimeSchema,
      deliveryStatus: z.string().nullable(),
    })
    .nullable(),
  unread: z.boolean(),
  botPaused: z.boolean(),
  botPausedReason: z.string().nullable(),
  escalated: z.boolean(),
  takenBy: z.object({ id: uuidSchema, name: z.string() }).nullable(),
  window: z.object({
    state: z.enum(CONVERSATION_WINDOW_STATES),
    closesAt: isoDateTimeSchema.nullable(),
    action: z.enum(CONVERSATION_WINDOW_ACTIONS),
    /** Reapertura fuera de 24 h ya enviada (se limpia cuando el cliente escribe). */
    reopenSentAt: isoDateTimeSchema.nullable(),
  }),
  /** Estado de la conversación (`active`, `escalated`, `closed`). */
  status: z.enum(CONVERSATION_STATUSES),
  /** Bandeja (número de WhatsApp) y vía del último entrante; null fuera de WhatsApp. */
  route: z.object({ numberId: uuidSchema, provider: z.enum(WHATSAPP_PROVIDERS) }).nullable(),
  /** Estado personal: fijado y archivado por quien consulta. */
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  /** contacto bloqueado (no entra al asistente). */
  blocked: z.boolean().default(false),
  /** etiquetas del chat. */
  labels: z.array(z.object({ id: uuidSchema, name: z.string(), color: z.string() })).default([]),
  /** chat iniciado por un asesor (nuevo chat); el cliente aún puede no haber escrito. */
  startedByAdvisor: z.boolean().default(false),
  /** marcada como spam (motivo, quién y cuándo); null si no lo está. */
  spam: inboxSpamSchema.nullable().default(null),
})
export type InboxItem = z.infer<typeof inboxItemSchema>

export const inboxPageSchema = z.object({
  items: z.array(inboxItemSchema),
  nextCursor: z.string().nullable(),
  /** fijados por mí que cumplen los filtros (solo en la primera página; fuera de `items`). */
  pinned: z.array(inboxItemSchema).default([]),
})
export type InboxPage = z.infer<typeof inboxPageSchema>

/** Conteos dentro del mismo canal/bandeja que la lista (los chips cuentan lo que filtran). */
export const inboxCountsQuerySchema = z.object({
  channel: z.enum(CHANNEL_TYPES).optional(),
  numberId: uuidSchema.optional(),
})
export type InboxCountsQuery = z.infer<typeof inboxCountsQuerySchema>

export const inboxCountsSchema = z.object({
  /** Todas las visibles (no archivadas ni eliminadas; las cerradas por inactividad cuentan). */
  all: z.number().int().min(0).max(99),
  unread: z.number().int().min(0).max(99),
  mine: z.number().int().min(0).max(99),
  escalated: z.number().int().min(0).max(99),
  paused: z.number().int().min(0).max(99),
  /** archivados por mí y contactos bloqueados. */
  archived: z.number().int().min(0).max(99).default(0),
  blocked: z.number().int().min(0).max(99).default(0),
  /** chats con contactos que aún no responden («Sin respuesta»). */
  contacts: z.number().int().min(0).max(99).default(0),
  /** conversaciones en «Spam». */
  spam: z.number().int().min(0).max(99).default(0),
})
export type InboxCounts = z.infer<typeof inboxCountsSchema>

export const takeConversationSchema = z.object({
  /** Tomarla aunque la tenga otra persona (admin, o confirmación explícita). */
  force: z.boolean().default(false),
})
export type TakeConversationInput = z.infer<typeof takeConversationSchema>

/*
 * Al devolverle el chat al Empleado IA (soltar, encenderlo, `#ia on`): si lo último es del
 * cliente y nadie le contestó, corre UN turno normal con lo pendiente; si es del equipo, espera.
 *  - `reply`: va a correr el turno (la IA decide qué responder, o no responder).
 *  - `stale`: lo último es del cliente pero tiene más de `assistant_resume_max_hours` (`hours`).
 *  - `none`: no hay nada que atender o una regla del turno lo impide (`reason`).
 */
export const ASSISTANT_RESUME_SKIP_REASONS = [
  /** Lo último es del equipo o del Empleado IA (o el cliente nunca escribió). */
  'answered',
  'closed',
  'paused',
  'bot_disabled',
  'blocked',
  /** ya no se emite (encender el Empleado IA responde aunque haya una escalación abierta). */
  'escalation_open',
  /** Fuera de la ventana de 24 h de Meta (Cloud API, Instagram, Messenger). */
  'window_closed',
  'test_mode',
  'no_channel',
] as const
export type AssistantResumeSkipReason = (typeof ASSISTANT_RESUME_SKIP_REASONS)[number]

export const assistantResumeSchema = z.object({
  action: z.enum(['reply', 'stale', 'none']),
  reason: z.enum(ASSISTANT_RESUME_SKIP_REASONS).nullable(),
  /** Horas (enteras) desde el último mensaje del cliente; null si no aplica. */
  hours: z.number().int().nonnegative().nullable(),
})
export type AssistantResume = z.infer<typeof assistantResumeSchema>

/** `POST /v1/conversations/:id/release`: la fila y qué hará el Empleado IA con lo pendiente. */
export const releaseConversationResultSchema = inboxItemSchema.extend({
  assistantResume: assistantResumeSchema,
})
export type ReleaseConversationResult = z.infer<typeof releaseConversationResultSchema>

/**
 * `POST /v1/conversations/:id/ai-reply` («Responder con IA» tras una falla): vuelve a correr
 * el turno del Empleado IA con lo que el cliente dejó sin respuesta. `replied`: salió la
 * respuesta; `no_reply`: la IA decidió no responder (`reason`); `queued`: el cliente seguía
 * escribiendo y el turno queda programado. Si la IA vuelve a fallar: 502 AI_REPLY_FAILED.
 */
export const aiReplyResultSchema = z.object({
  status: z.enum(['replied', 'no_reply', 'queued']),
  reason: z.string().nullable(),
})
export type AiReplyResult = z.infer<typeof aiReplyResultSchema>

export const conversationReadResultSchema = z.object({
  conversationId: uuidSchema,
  lastReadAt: isoDateTimeSchema,
})
export type ConversationReadResult = z.infer<typeof conversationReadResultSchema>

/** `POST /v1/conversations/:id/template`: la reapertura guardada (sale por el worker). */
export const conversationTemplateResultSchema = z.object({
  sent: z.literal(true),
  message: messageSchema,
})
export type ConversationTemplateResult = z.infer<typeof conversationTemplateResultSchema>

/** `details` de 409 WINDOW_CLOSED: lo que sí se puede hacer. */
export const windowClosedDetailsSchema = z.object({
  action: z.enum(CONVERSATION_WINDOW_ACTIONS),
  closesAt: isoDateTimeSchema.nullable(),
})
export type WindowClosedDetails = z.infer<typeof windowClosedDetailsSchema>

/** Motivo del anti-spam (§7) cuando bloquea un envío proactivo de una persona. */
export const PROACTIVE_BLOCK_REASONS = [
  'limit',
  'opt_out',
  'warmup',
  'quality',
  // contacto bloqueado; chat nuevo sin respuesta del cliente; tope de chats nuevos por día.
  'blocked',
  'unanswered',
  'daily_new_chats',
] as const
export type ProactiveBlockReason = (typeof PROACTIVE_BLOCK_REASONS)[number]
export const proactiveLimitDetailsSchema = z.object({
  reason: z.enum(PROACTIVE_BLOCK_REASONS),
})
export type ProactiveLimitDetails = z.infer<typeof proactiveLimitDetailsSchema>
