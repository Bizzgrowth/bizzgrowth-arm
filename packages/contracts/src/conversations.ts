import { z } from 'zod'
import { assistantTraceSchema } from './assistant-trace'
import { isoDateTimeSchema, uuidSchema } from './common'
import { CONVERSATION_STATUSES, MESSAGE_ROLES } from './enums'
import { groupMessageFields } from './group-message'
import { richMessageFields } from './message-media'

/*
 * Conversaciones de WhatsApp y sus mensajes.
 *   GET   /v1/leads/:id/conversations           → { items: Conversation[] } (recientes primero)
 *   GET   /v1/conversations/:id                 → Conversation
 *   PATCH /v1/conversations/:id                 ConversationUpdateInput → Conversation (leads:write)
 *   POST  /v1/conversations/:id/bot/pause       BotPauseInput (leads.ts) → Conversation
 *   POST  /v1/conversations/:id/bot/resume      → Conversation
 *   GET   /v1/conversations/:id/messages        MessageListQuery → MessagePage (cursor por fecha)
 *   POST  /v1/conversations/:id/messages        SendMessageInput → 201 Message
 *         (mensaje humano: se envía por el canal de WhatsApp del tenant y pausa el bot)
 *   GET   /v1/conversations/:id/messages/:messageId/delivery → MessageDelivery
 *         (estado de entrega de un mensaje saliente; 404 si no es de esa conversación)
 * Mensajes nuevos llegan en tiempo real por SSE (`message.created`, realtime.ts); v1 sondeaba
 * cada 5 s.
 */

export const conversationStatusSchema = z.enum(CONVERSATION_STATUSES)
export const messageRoleSchema = z.enum(MESSAGE_ROLES)

export const conversationSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  leadId: uuidSchema,
  status: conversationStatusSchema,
  botPaused: z.boolean(),
  botPausedAt: isoDateTimeSchema.nullable(),
  botPausedReason: z.string().nullable(),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable(),
  lastMessageAt: isoDateTimeSchema.nullable(),
  messageCount: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Conversation = z.infer<typeof conversationSchema>

export const conversationUpdateSchema = z.object({
  status: conversationStatusSchema,
})
export type ConversationUpdateInput = z.infer<typeof conversationUpdateSchema>

/**
 * Autor de un mensaje (5.5): `customer` = el cliente (role user), `bot` = el asistente IA
 * (assistant sin usuario), `agent` = un asesor desde el dashboard o la API (assistant con
 * `senderUserId`), `system` = avisos del sistema.
 */
export const MESSAGE_AUTHORS = ['customer', 'bot', 'agent', 'system'] as const
export const messageAuthorSchema = z.enum(MESSAGE_AUTHORS)
export type MessageAuthor = z.infer<typeof messageAuthorSchema>

export const MESSAGE_DELIVERY_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed'] as const

/** Autor a partir de `role` + `senderUserId` (misma regla en API y web). */
export function messageAuthorOf(
  role: string,
  senderUserId: string | null | undefined,
  /** Escrito por una persona desde la app del proveedor (Instagram/Messenger, `is_echo`). */
  humanViaProvider = false,
): MessageAuthor {
  if (role === 'user') return 'customer'
  if (role === 'system') return 'system'
  return senderUserId || humanViaProvider ? 'agent' : 'bot'
}

export const messageSchema = z.object({
  id: uuidSchema,
  conversationId: uuidSchema,
  role: messageRoleSchema,
  content: z.string(),
  whatsappMessageId: z.string().nullable(),
  tokensUsed: z.number().int().nonnegative(),
  createdAt: isoDateTimeSchema,
  /** La API siempre los envía; opcionales solo por compatibilidad con clientes anteriores. */
  author: messageAuthorSchema.optional(),
  /** Asesor que escribió el mensaje (author = agent). */
  senderUserId: uuidSchema.nullable().optional(),
  /** Estado de entrega por WhatsApp de los mensajes salientes (null en entrantes). */
  deliveryStatus: z.enum(MESSAGE_DELIVERY_STATUSES).nullable().optional(),
  /** Archivo adjunto (audio, imagen, video, documento) guardado en el storage propio. */
  mediaUrl: z.string().nullable().optional(),
  mediaType: z.string().nullable().optional(),
  /**
   * Lo escribió una persona del equipo desde la app de Meta (Instagram/Messenger: `is_echo` que
   * no es del asistente). `author = agent` sin `senderUserId`.
   */
  humanViaProvider: z.boolean().optional(),
  /** tipo, multimedia web, ubicación, contactos, enlace, cita, reacciones, estados. */
  ...richMessageFields,
  /**
   * traza INTERNA del turno del Empleado IA (plegada en la Bandeja). En su respuesta
   * (`outcome: replied`) o, si no respondió, en el mensaje del cliente que lo originó
   * (`no_reply`). Nunca llega al cliente ni a la IA.
   */
  assistantTrace: assistantTraceSchema.nullable().optional(),
  /** autor del mensaje en un chat de GRUPO y marca del copiloto. */
  ...groupMessageFields,
})
export type Message = z.infer<typeof messageSchema>

/**
 * Paginación por cursor: los `limit` mensajes más recientes anteriores a `before`.
 * `order` = orden de `items` en la respuesta: `asc` (cronológico, por defecto) o `desc`
 * (más recientes primero). El cursor es el mismo en ambos casos.
 */
export const messageListQuerySchema = z.object({
  before: isoDateTimeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  order: z.enum(['asc', 'desc']).default('asc'),
  /** solo mis destacados. */
  starred: z.enum(['true', 'false']).optional(),
  /** incluir los eliminados «para mí» (solo admin; para el resto se ignora). */
  includeHidden: z.enum(['true', 'false']).optional(),
  /**
   * `contact` = UN chat por persona: esta conversación y las ANTERIORES del mismo contacto
   * (lead) sin eliminar, en orden, con `conversations` para los separadores.
   */
  thread: z.enum(['contact']).optional(),
})
export type MessageListQuery = z.infer<typeof messageListQuerySchema>

/** una conversación del hilo del contacto (para el separador «Conversación cerrada…»). */
export const threadConversationSchema = z.object({
  id: uuidSchema,
  status: z.enum(CONVERSATION_STATUSES),
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable(),
})
export type ThreadConversation = z.infer<typeof threadConversationSchema>

export const messagePageSchema = z.object({
  items: z.array(messageSchema),
  /** Cursor para la página anterior (`createdAt` del mensaje más antiguo) o null. */
  nextBefore: isoDateTimeSchema.nullable(),
  /** con `thread=contact`, las conversaciones del hilo (de la más vieja a la vigente). */
  conversations: z.array(threadConversationSchema).optional(),
})
export type MessagePage = z.infer<typeof messagePageSchema>

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Escribe un mensaje').max(4096),
  /** Pausar el bot al responder manualmente (por defecto sí). */
  pauseBot: z.boolean().default(true),
  /** responder citando este mensaje (de la misma conversación). */
  replyToId: uuidSchema.optional(),
})
export type SendMessageInput = z.infer<typeof sendMessageSchema>

/**
 * Estado de entrega de UN mensaje (7.9): lo consulta el panel tras enviar una respuesta manual.
 * `deliveryStatus` null = mensaje entrante (o anterior al registro de entregas);
 * `whatsappMessageId` = id del proveedor (WhatsApp/Instagram/Messenger) una vez enviado.
 */
export const messageDeliverySchema = z.object({
  deliveryStatus: z.enum(MESSAGE_DELIVERY_STATUSES).nullable(),
  whatsappMessageId: z.string().nullable(),
})
export type MessageDelivery = z.infer<typeof messageDeliverySchema>
