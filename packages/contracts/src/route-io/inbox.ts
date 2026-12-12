import { messageSchema } from '../conversations'
import {
  aiReplyResultSchema,
  conversationReadResultSchema,
  conversationTemplateResultSchema,
  inboxCountsQuerySchema,
  inboxCountsSchema,
  inboxItemSchema,
  inboxPageSchema,
  inboxQuerySchema,
  releaseConversationResultSchema,
  takeConversationSchema,
} from '../inbox'
import {
  groupReadResultSchema,
  inboxGroupDetailSchema,
  inboxGroupListSchema,
  inboxGroupsQuerySchema,
} from '../inbox-groups'
import {
  ATTACHMENT_FIELDS,
  deleteMessageQuerySchema,
  editMessageSchema,
  forwardInputSchema,
  forwardResultSchema,
  inboxMediaSettingsViewSchema,
  messageRevisionsSchema,
  reactionInputSchema,
  starInputSchema,
  starResultSchema,
  starredPageSchema,
  starredQuerySchema,
  typingResultSchema,
} from '../inbox-messages'
import { replySuggestionSchema, suggestReplyInputSchema } from '../reply-suggest'
import { defineRoutes, json } from './types'

/** bandeja de conversaciones (lista, conteos, leído, tomar/soltar, reapertura). */
export const INBOX_ROUTE_IO = defineRoutes({
  'GET /v1/inbox': { query: inboxQuerySchema, response: json(inboxPageSchema) },
  'GET /v1/inbox/counts': { query: inboxCountsQuerySchema, response: json(inboxCountsSchema) },
  'GET /v1/inbox/:id': { response: json(inboxItemSchema) },
  'POST /v1/conversations/:id/read': { response: json(conversationReadResultSchema) },
  'POST /v1/conversations/:id/take': {
    body: takeConversationSchema,
    response: json(inboxItemSchema),
  },
  'POST /v1/conversations/:id/release': { response: json(releaseConversationResultSchema) },
  'POST /v1/conversations/:id/ai-reply': { response: json(aiReplyResultSchema) },
  // respuesta sugerida por la IA (borrador; nunca se envía sola).
  'POST /v1/conversations/:id/suggest-reply': {
    body: suggestReplyInputSchema,
    response: json(replySuggestionSchema),
  },
  // «No es spam» (misma respuesta que soltar: la fila y qué hará el Empleado IA).
  'POST /v1/conversations/:id/not-spam': { response: json(releaseConversationResultSchema) },
  'POST /v1/conversations/:id/template': {
    response: json(conversationTemplateResultSchema, { status: 201 }),
  },
  // mensajes ricos y acciones sobre mensajes.
  'GET /v1/inbox/media-settings': { response: json(inboxMediaSettingsViewSchema) },
  'GET /v1/inbox/starred': { query: starredQuerySchema, response: json(starredPageSchema) },
  'POST /v1/conversations/:id/attachments': {
    multipart: ATTACHMENT_FIELDS,
    response: json(messageSchema, { status: 201 }),
  },
  'PATCH /v1/conversations/:id/messages/:messageId': {
    body: editMessageSchema,
    response: json(messageSchema),
  },
  'DELETE /v1/conversations/:id/messages/:messageId': {
    query: deleteMessageQuerySchema,
    response: json(messageSchema),
  },
  'POST /v1/conversations/:id/messages/:messageId/restore': { response: json(messageSchema) },
  'GET /v1/conversations/:id/messages/:messageId/revisions': {
    response: json(messageRevisionsSchema),
  },
  'PUT /v1/conversations/:id/messages/:messageId/reaction': {
    body: reactionInputSchema,
    response: json(messageSchema),
  },
  'PUT /v1/conversations/:id/messages/:messageId/star': {
    body: starInputSchema,
    response: json(starResultSchema),
  },
  'POST /v1/conversations/:id/messages/:messageId/forward': {
    body: forwardInputSchema,
    response: json(forwardResultSchema, { status: 201 }),
  },
  'GET /v1/conversations/:id/messages/:messageId/link-preview': {
    response: json(messageSchema),
  },
  // reintentar lo no entregado y «escribiendo…» hacia el cliente.
  'POST /v1/conversations/:id/messages/:messageId/retry': { response: json(messageSchema) },
  'POST /v1/conversations/:id/typing': { response: json(typingResultSchema) },
  // grupos de WhatsApp en la Bandeja.
  'GET /v1/inbox/groups': { query: inboxGroupsQuerySchema, response: json(inboxGroupListSchema) },
  'GET /v1/inbox/groups/:id': { response: json(inboxGroupDetailSchema) },
  'POST /v1/inbox/groups/:id/read': { response: json(groupReadResultSchema) },
})
