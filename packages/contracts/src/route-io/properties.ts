import { z } from 'zod'
import {
  availabilityReplaceSchema,
  ownerAvailabilitySchema,
  ownerAvailabilitySummarySchema,
  ownerCreateSchema,
  ownerDetailSchema,
  ownerListItemSchema,
  ownerListQuerySchema,
  ownerUpdateSchema,
} from '../owners'
import {
  propertyAssistantMediaLimitSchema,
  propertyCreateSchema,
  propertyDetailSchema,
  propertyListItemSchema,
  propertyListQuerySchema,
  propertyStatsSchema,
  propertyUpdateSchema,
  propertyViewResultSchema,
} from '../properties'
import { propertyExtractInputSchema, propertyExtractionSchema } from '../property-extraction'
import {
  mediaCompleteSchema,
  mediaStatusQuerySchema,
  mediaUploadResultSchema,
  propertyMediaSchema,
} from '../property-media'
import { created, defineRoutes, deleted, json, nonJson, page, TUS } from './types'

const tus = { response: TUS } as const

/** Propiedades, su multimedia (tus incluido) y propietarios. */
export const PROPERTIES_ROUTE_IO = defineRoutes({
  'GET /v1/properties': { query: propertyListQuerySchema, response: page(propertyListItemSchema) },
  'POST /v1/properties': { body: propertyCreateSchema, response: created(propertyDetailSchema) },
  'GET /v1/properties/assistant-media-limit': {
    response: json(propertyAssistantMediaLimitSchema),
  },
  'GET /v1/properties/:id': { response: json(propertyDetailSchema) },
  'PATCH /v1/properties/:id': { body: propertyUpdateSchema, response: json(propertyDetailSchema) },
  'DELETE /v1/properties/:id': { response: deleted },
  'GET /v1/properties/:id/stats': { response: json(propertyStatsSchema) },
  'POST /v1/properties/:id/duplicate': { response: created(propertyDetailSchema) },
  'POST /v1/properties/:id/views': { response: json(propertyViewResultSchema) },
  'POST /v1/properties/extract': {
    body: propertyExtractInputSchema,
    response: json(propertyExtractionSchema),
  },

  // Multimedia
  'GET /v1/properties/media': {
    query: mediaStatusQuerySchema,
    response: json(z.array(propertyMediaSchema)),
  },
  'POST /v1/properties/media': {
    multipart: ['file', 'kind'],
    response: created(mediaUploadResultSchema),
  },
  // 201 al registrarla; 200 si ya estaba registrada (idempotente por `uploadId`).
  'POST /v1/properties/media/complete': {
    body: mediaCompleteSchema,
    response: created(propertyMediaSchema),
  },
  'POST /v1/properties/media/:id/retry': { response: json(propertyMediaSchema) },
  'GET /v1/properties/media/:id/preview': {
    response: nonJson('file', 'imagen privada de moderación (binario, no JSON)'),
  },
  'DELETE /v1/properties/media/:id': { response: deleted },
  'GET /v1/properties/media/uploads': tus,
  'HEAD /v1/properties/media/uploads': tus,
  'POST /v1/properties/media/uploads': tus,
  'PATCH /v1/properties/media/uploads': tus,
  'DELETE /v1/properties/media/uploads': tus,
  'OPTIONS /v1/properties/media/uploads': tus,
  'GET /v1/properties/media/uploads/:uploadId': tus,
  'HEAD /v1/properties/media/uploads/:uploadId': tus,
  'POST /v1/properties/media/uploads/:uploadId': tus,
  'PATCH /v1/properties/media/uploads/:uploadId': tus,
  'DELETE /v1/properties/media/uploads/:uploadId': tus,
  'OPTIONS /v1/properties/media/uploads/:uploadId': tus,

  // Propietarios
  'GET /v1/owners': { query: ownerListQuerySchema, response: page(ownerListItemSchema) },
  'POST /v1/owners': { body: ownerCreateSchema, response: created(ownerDetailSchema) },
  'GET /v1/owners/:id': { response: json(ownerDetailSchema) },
  'PATCH /v1/owners/:id': { body: ownerUpdateSchema, response: json(ownerDetailSchema) },
  'DELETE /v1/owners/:id': { response: deleted },
  'GET /v1/owners/:id/availability': { response: json(ownerAvailabilitySchema) },
  'PUT /v1/owners/:id/availability': {
    body: availabilityReplaceSchema,
    response: json(ownerAvailabilitySchema),
  },
  'GET /v1/properties/:id/owner-availability': { response: json(ownerAvailabilitySummarySchema) },
})
