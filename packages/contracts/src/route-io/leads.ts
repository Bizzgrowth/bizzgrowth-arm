import { consentListQuerySchema, consentRecordSchema } from '../consents'
import {
  conversationSchema,
  conversationUpdateSchema,
  messageDeliverySchema,
  messageListQuerySchema,
  messagePageSchema,
  messageSchema,
  sendMessageSchema,
} from '../conversations'
import {
  dataRequestCloseSchema,
  dataRequestCreateSchema,
  dataRequestExtendSchema,
  dataRequestListQuerySchema,
  dataRequestSchema,
  leadSuppressInputSchema,
  leadSuppressResultSchema,
} from '../data-rights'
import { avatarQuerySchema } from '../inbox-chat'
import { leadExportSchema } from '../lead-export'
import { leadListExportQuerySchema } from '../lead-list-export'
import { leadNoteInputSchema, leadNoteSchema } from '../lead-notes'
import { leadCloseSuggestionActionSchema } from '../lead-review'
import {
  botPauseResultSchema,
  botPauseSchema,
  leadBoardQuerySchema,
  leadBoardSchema,
  leadCreateSchema,
  leadDetailSchema,
  leadListItemSchema,
  leadListQuerySchema,
  leadMergeHistoryItemSchema,
  leadMergeInputSchema,
  leadMergePreviewInputSchema,
  leadMergePreviewSchema,
  leadMergeResultSchema,
  leadPropertyViewInputSchema,
  leadPropertyViewSchema,
  leadStatusMoveSchema,
  leadUpdateSchema,
} from '../leads'
import { created, defineRoutes, deleted, items, json, nonJson, page } from './types'

const leadDetail = { response: json(leadDetailSchema) } as const

/** Leads, conversaciones, autorizaciones de datos y derechos de los titulares. */
export const LEADS_ROUTE_IO = defineRoutes({
  'GET /v1/leads': { query: leadListQuerySchema, response: page(leadListItemSchema) },
  'GET /v1/leads/board': { query: leadBoardQuerySchema, response: json(leadBoardSchema) },
  // CSV descargable del listado con los filtros activos.
  'GET /v1/leads/export': {
    query: leadListExportQuerySchema,
    response: nonJson('file', 'CSV descargable (text/csv)'),
  },
  'POST /v1/leads': { body: leadCreateSchema, response: created(leadDetailSchema) },
  'GET /v1/leads/:id': leadDetail,
  // la misma foto de la Bandeja por lead (sin conversación); solo lectura → 404.
  'GET /v1/leads/:id/avatar': {
    query: avatarQuerySchema,
    response: nonJson('file', 'foto de perfil del contacto (image/webp)'),
  },
  'PATCH /v1/leads/:id': { body: leadUpdateSchema, ...leadDetail },
  'PATCH /v1/leads/:id/status': { body: leadStatusMoveSchema, ...leadDetail },
  'DELETE /v1/leads/:id': { response: deleted },
  'POST /v1/leads/:id/bot/pause': { body: botPauseSchema, response: json(botPauseResultSchema) },
  'POST /v1/leads/:id/bot/resume': { response: json(botPauseResultSchema) },
  'GET /v1/leads/:id/property-views': { response: items(leadPropertyViewSchema) },
  'POST /v1/leads/:id/property-views': {
    body: leadPropertyViewInputSchema,
    response: created(leadPropertyViewSchema),
  },
  'DELETE /v1/leads/:id/property-views/:propertyId': { response: deleted },
  // Fusión manual entre canales.
  'POST /v1/leads/:id/merge/preview': {
    body: leadMergePreviewInputSchema,
    response: json(leadMergePreviewSchema),
  },
  'POST /v1/leads/:id/merge': { body: leadMergeInputSchema, response: json(leadMergeResultSchema) },
  'GET /v1/leads/:id/merges': { response: items(leadMergeHistoryItemSchema) },
  // notas del equipo con autor y fecha.
  'GET /v1/leads/:id/notes': { response: items(leadNoteSchema) },
  'POST /v1/leads/:id/notes': { body: leadNoteInputSchema, response: created(leadNoteSchema) },
  'DELETE /v1/leads/:id/notes/:noteId': { response: deleted },
  // validar un cliente del portal y confirmar/descartar cierres sugeridos.
  'POST /v1/leads/:id/verify': leadDetail,
  'POST /v1/leads/:id/close-suggestion/confirm': {
    body: leadCloseSuggestionActionSchema,
    ...leadDetail,
  },
  'POST /v1/leads/:id/close-suggestion/dismiss': {
    body: leadCloseSuggestionActionSchema,
    ...leadDetail,
  },

  // autorizaciones de datos
  'GET /v1/leads/:id/consents': { response: items(consentRecordSchema) },
  'GET /v1/consents': { query: consentListQuerySchema, response: page(consentRecordSchema) },

  // derechos de los titulares
  'GET /v1/leads/:id/data-requests': { response: items(dataRequestSchema) },
  'POST /v1/leads/:id/data-requests': {
    body: dataRequestCreateSchema,
    response: created(dataRequestSchema),
  },
  'GET /v1/leads/:id/export': { response: json(leadExportSchema) },
  'POST /v1/leads/:id/suppress': {
    body: leadSuppressInputSchema,
    response: json(leadSuppressResultSchema),
  },
  'GET /v1/data-requests': { query: dataRequestListQuerySchema, response: page(dataRequestSchema) },
  'POST /v1/data-requests/:id/extend': {
    body: dataRequestExtendSchema,
    response: json(dataRequestSchema),
  },
  'POST /v1/data-requests/:id/close': {
    body: dataRequestCloseSchema,
    response: json(dataRequestSchema),
  },

  // Conversaciones
  'GET /v1/leads/:id/conversations': { response: items(conversationSchema) },
  'GET /v1/conversations/:id': { response: json(conversationSchema) },
  'PATCH /v1/conversations/:id': {
    body: conversationUpdateSchema,
    response: json(conversationSchema),
  },
  'POST /v1/conversations/:id/bot/pause': {
    body: botPauseSchema,
    response: json(conversationSchema),
  },
  'POST /v1/conversations/:id/bot/resume': { response: json(conversationSchema) },
  'GET /v1/conversations/:id/messages': {
    query: messageListQuerySchema,
    response: json(messagePageSchema),
  },
  'POST /v1/conversations/:id/messages': {
    body: sendMessageSchema,
    response: created(messageSchema),
  },
  'GET /v1/conversations/:id/messages/:messageId/delivery': {
    response: json(messageDeliverySchema),
  },
})
