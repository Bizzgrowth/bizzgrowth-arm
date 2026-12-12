import { deletedSchema, itemsSchema } from '../common'
import { inboxItemSchema } from '../inbox'
import {
  attachmentsPageSchema,
  attachmentsQuerySchema,
  avatarQuerySchema,
  blockedContactSchema,
  blockedQuerySchema,
  blockInputSchema,
  blockResultSchema,
  contactProfileSchema,
  conversationSearchQuerySchema,
  conversationSearchSchema,
  newChatCheckResultSchema,
  newChatCheckSchema,
  newChatResultSchema,
  newChatSchema,
} from '../inbox-chat'
import {
  archiveInputSchema,
  conversationLabelsInputSchema,
  deletedConversationSchema,
  inboxLabelInputSchema,
  inboxLabelPatchSchema,
  inboxLabelSchema,
  inboxSettingsPatchSchema,
  inboxSettingsSchema,
  pinInputSchema,
  quickReplyInputSchema,
  quickReplyPatchSchema,
  quickReplySchema,
} from '../inbox-tools'
import { defineRoutes, json, nonJson } from './types'

/** Bandeja como WhatsApp Web (chat nuevo, perfil, bloqueo, etiquetas, respuestas rápidas). */
export const INBOX_CHAT_ROUTE_IO = defineRoutes({
  'POST /v1/inbox/new-chat/check': {
    body: newChatCheckSchema,
    response: json(newChatCheckResultSchema),
  },
  'POST /v1/inbox/new-chat': {
    body: newChatSchema,
    response: json(newChatResultSchema, { status: 201 }),
  },
  'GET /v1/inbox/:id/profile': { response: json(contactProfileSchema) },
  // foto de perfil guardada (WebP privado, caché privada del navegador).
  'GET /v1/inbox/:id/avatar': {
    query: avatarQuerySchema,
    response: nonJson('file', 'foto de perfil del contacto (image/webp)'),
  },
  'GET /v1/inbox/:id/attachments': {
    query: attachmentsQuerySchema,
    response: json(attachmentsPageSchema),
  },
  'GET /v1/inbox/:id/search': {
    query: conversationSearchQuerySchema,
    response: json(conversationSearchSchema),
  },
  'GET /v1/inbox/blocked': {
    query: blockedQuerySchema,
    response: json(itemsSchema(blockedContactSchema)),
  },
  'DELETE /v1/inbox/blocked/:id': { response: json(blockResultSchema) },
  'GET /v1/inbox/deleted': { response: json(itemsSchema(deletedConversationSchema)) },
  'GET /v1/inbox/labels': { response: json(itemsSchema(inboxLabelSchema)) },
  'POST /v1/inbox/labels': {
    body: inboxLabelInputSchema,
    response: json(inboxLabelSchema, { status: 201 }),
  },
  'PATCH /v1/inbox/labels/:id': { body: inboxLabelPatchSchema, response: json(inboxLabelSchema) },
  'DELETE /v1/inbox/labels/:id': { response: json(deletedSchema) },
  'GET /v1/inbox/quick-replies': { response: json(itemsSchema(quickReplySchema)) },
  'POST /v1/inbox/quick-replies': {
    body: quickReplyInputSchema,
    response: json(quickReplySchema, { status: 201 }),
  },
  'PATCH /v1/inbox/quick-replies/:id': {
    body: quickReplyPatchSchema,
    response: json(quickReplySchema),
  },
  'DELETE /v1/inbox/quick-replies/:id': { response: json(deletedSchema) },
  'GET /v1/inbox/settings': { response: json(inboxSettingsSchema) },
  'PATCH /v1/inbox/settings': {
    body: inboxSettingsPatchSchema,
    response: json(inboxSettingsSchema),
  },
  'POST /v1/conversations/:id/pin': { body: pinInputSchema, response: json(inboxItemSchema) },
  'POST /v1/conversations/:id/archive': {
    body: archiveInputSchema,
    response: json(inboxItemSchema),
  },
  'POST /v1/conversations/:id/unread': { response: json(inboxItemSchema) },
  'PUT /v1/conversations/:id/labels': {
    body: conversationLabelsInputSchema,
    response: json(inboxItemSchema),
  },
  'POST /v1/conversations/:id/block': { body: blockInputSchema, response: json(blockResultSchema) },
  'DELETE /v1/conversations/:id/block': { response: json(blockResultSchema) },
  'DELETE /v1/conversations/:id': { response: json(deletedSchema) },
  'POST /v1/conversations/:id/restore': { response: json(inboxItemSchema) },
})
