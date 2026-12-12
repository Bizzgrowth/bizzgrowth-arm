import { appointmentRemindersSchema } from '../appointment-reminders'
import {
  advisorAvailabilityInputSchema,
  advisorAvailabilitySchema,
  advisorBlockInputSchema,
  advisorBlockSchema,
  appointmentRescheduleSchema,
  freeSlotsQuerySchema,
  freeSlotsSchema,
} from '../appointment-slots'
import {
  appointmentSeenInputSchema,
  appointmentSeenResultSchema,
  appointmentUnseenSchema,
} from '../appointment-unseen'
import {
  appointmentApprovalSchema,
  appointmentCalendarQuerySchema,
  appointmentCancelSchema,
  appointmentCompleteSchema,
  appointmentCreateResultSchema,
  appointmentCreateSchema,
  appointmentEscalateSchema,
  appointmentItemSchema,
  appointmentListQuerySchema,
  appointmentUpdateSchema,
  ownerAvailabilityQuerySchema,
} from '../appointments'
import { documentListQuerySchema, documentSchema, documentUpdateSchema } from '../documents'
import {
  escalationAssignSchema,
  escalationAttachmentSchema,
  escalationCloseSchema,
  escalationCreateResultSchema,
  escalationCreateSchema,
  escalationDetailSchema,
  escalationListItemSchema,
  escalationListQuerySchema,
  escalationNoteSchema,
  escalationResolveSchema,
  escalationUpdateSchema,
} from '../escalations'
import {
  excludedContactCreateSchema,
  excludedContactListQuerySchema,
  excludedContactSchema,
} from '../excluded-contacts'
import {
  dataImportSchema,
  importConfirmInputSchema,
  importListQuerySchema,
  importPreviewInputSchema,
  importPreviewSchema,
  importTemplateQuerySchema,
} from '../imports'
import { ownerAvailabilitySummarySchema } from '../owners'
import { created, defineRoutes, deleted, items, json, nonJson, page } from './types'

const escalation = { response: json(escalationDetailSchema) } as const
const appointment = { response: json(appointmentItemSchema) } as const

/** Escalaciones, citas, importación masiva, documentos del asistente y contactos excluidos. */
export const OPERATIONS_ROUTE_IO = defineRoutes({
  // Escalaciones
  'GET /v1/escalations': {
    query: escalationListQuerySchema,
    response: page(escalationListItemSchema),
  },
  // 201 nueva · 200 si se deduplicó contra una abierta (`deduplicated: true`).
  'POST /v1/escalations': {
    body: escalationCreateSchema,
    response: created(escalationCreateResultSchema),
  },
  'GET /v1/escalations/:id': escalation,
  'PATCH /v1/escalations/:id': { body: escalationUpdateSchema, ...escalation },
  'POST /v1/escalations/:id/assign': { body: escalationAssignSchema, ...escalation },
  'POST /v1/escalations/:id/resolve': { body: escalationResolveSchema, ...escalation },
  'POST /v1/escalations/:id/close': { body: escalationCloseSchema, ...escalation },
  'POST /v1/escalations/:id/reopen': { body: escalationNoteSchema, ...escalation },
  'POST /v1/escalations/:id/notes': { body: escalationNoteSchema, ...escalation },
  'GET /v1/escalations/:id/attachments': { response: items(escalationAttachmentSchema) },
  'POST /v1/escalations/:id/attachments': {
    multipart: ['file'],
    response: created(escalationAttachmentSchema),
  },
  'DELETE /v1/escalations/:id/attachments/:attachmentId': { response: deleted },

  // Citas
  'GET /v1/appointments': {
    query: appointmentListQuerySchema,
    response: page(appointmentItemSchema),
  },
  'GET /v1/appointments/calendar': {
    query: appointmentCalendarQuerySchema,
    response: items(appointmentItemSchema),
  },
  'GET /v1/appointments/owner-availability': {
    query: ownerAvailabilityQuerySchema,
    response: json(ownerAvailabilitySummarySchema),
  },
  // 201 nueva · 200 si ya existía una cita cercana del lead (`deduplicated: true`).
  'POST /v1/appointments': {
    body: appointmentCreateSchema,
    response: created(appointmentCreateResultSchema),
  },
  'GET /v1/appointments/:id': appointment,
  'GET /v1/appointments/:id/reminders': { response: json(appointmentRemindersSchema) },
  'PATCH /v1/appointments/:id': { body: appointmentUpdateSchema, ...appointment },
  'POST /v1/appointments/:id/confirm': appointment,
  'POST /v1/appointments/:id/complete': { body: appointmentCompleteSchema, ...appointment },
  'POST /v1/appointments/:id/no-show': appointment,
  'POST /v1/appointments/:id/cancel': { body: appointmentCancelSchema, ...appointment },
  'POST /v1/appointments/:id/escalate': { body: appointmentEscalateSchema, ...appointment },
  'POST /v1/appointments/:id/approval': { body: appointmentApprovalSchema, ...appointment },
  // agenda (cupos libres y reprogramar con validación de cupo).
  'GET /v1/appointments/free-slots': {
    query: freeSlotsQuerySchema,
    response: json(freeSlotsSchema),
  },
  'POST /v1/appointments/:id/reschedule': { body: appointmentRescheduleSchema, ...appointment },
  // citas nuevas por persona y marca «visto hasta».
  'GET /v1/appointments/unseen': { response: json(appointmentUnseenSchema) },
  'POST /v1/appointments/seen': {
    body: appointmentSeenInputSchema,
    response: json(appointmentSeenResultSchema),
  },
  // franjas y bloqueos del asesor
  'GET /v1/team/:id/availability': { response: json(advisorAvailabilitySchema) },
  'PUT /v1/team/:id/availability': {
    body: advisorAvailabilityInputSchema,
    response: json(advisorAvailabilitySchema),
  },
  'POST /v1/team/:id/blocks': {
    body: advisorBlockInputSchema,
    response: created(advisorBlockSchema),
  },
  'DELETE /v1/team/:id/blocks/:blockId': { response: deleted },
  'GET /v1/profile/availability': { response: json(advisorAvailabilitySchema) },
  'PUT /v1/profile/availability': {
    body: advisorAvailabilityInputSchema,
    response: json(advisorAvailabilitySchema),
  },

  // importación masiva (las descargas son archivos, no JSON)
  'GET /v1/imports': { query: importListQuerySchema, response: page(dataImportSchema) },
  'POST /v1/imports': { multipart: ['file', 'entity'], response: created(dataImportSchema) },
  'GET /v1/imports/templates/:entity': {
    query: importTemplateQuerySchema,
    response: nonJson('file', 'Plantilla descargable (CSV o XLSX)'),
  },
  'GET /v1/imports/:id': { response: json(dataImportSchema) },
  'POST /v1/imports/:id/preview': {
    body: importPreviewInputSchema,
    response: json(importPreviewSchema),
  },
  'POST /v1/imports/:id/confirm': {
    body: importConfirmInputSchema,
    response: json(dataImportSchema, { status: 202 }),
  },
  'POST /v1/imports/:id/cancel': { response: json(dataImportSchema) },
  'GET /v1/imports/:id/rejections': { response: nonJson('file', 'CSV descargable (text/csv)') },

  // Documentos del asistente (RAG)
  'GET /v1/documents': { query: documentListQuerySchema, response: page(documentSchema) },
  'GET /v1/documents/:id': { response: json(documentSchema) },
  'POST /v1/documents': { multipart: ['file'], response: created(documentSchema) },
  'POST /v1/documents/:id/reprocess': { response: json(documentSchema) },
  'PATCH /v1/documents/:id': { body: documentUpdateSchema, response: json(documentSchema) },
  'DELETE /v1/documents/:id': { response: deleted },

  // Contactos excluidos
  'GET /v1/excluded-contacts': {
    query: excludedContactListQuerySchema,
    response: page(excludedContactSchema),
  },
  'POST /v1/excluded-contacts': {
    body: excludedContactCreateSchema,
    response: created(excludedContactSchema),
  },
  'DELETE /v1/excluded-contacts/:id': { response: deleted },
})
