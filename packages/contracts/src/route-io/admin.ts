import {
  apiKeyCreatedSchema,
  apiKeyCreateSchema,
  apiKeySchema,
  apiKeyUpdateSchema,
} from '../api-keys'
import { auditLogEntrySchema, auditLogListQuerySchema } from '../audit'
import { automationSchema, automationUpdateSchema } from '../automations'
import {
  externalSyncQueuedSchema,
  externalSyncSummarySchema,
  propertySyncStatusSchema,
} from '../external-sync'
import {
  integrationStatusSchema,
  integrationTestResultSchema,
  integrationUpdateSchema,
} from '../integrations'
import {
  monitorChatInputSchema,
  monitorChatResetResultSchema,
  monitorChatResetSchema,
  monitorChatResultSchema,
  processLogPageSchema,
  processLogQuerySchema,
  testRunListSchema,
  testRunQuerySchema,
  toolHealthSchema,
} from '../monitor'
import {
  webhookDeliveryListQuerySchema,
  webhookDeliverySchema,
  webhookEndpointCreatedSchema,
  webhookEndpointCreateSchema,
  webhookEndpointSchema,
  webhookEndpointUpdateSchema,
} from '../webhooks'
import { created, defineRoutes, deleted, items, json, page } from './types'

/**
 * Cuerpo ESTRICTO de `PUT /v1/integrations/:kind` por tipo: el panel debe validar con
 * estos (no con un esquema propio) para no enviar ni descartar claves que la API no conoce.
 */
export const INTEGRATION_UPDATE_SCHEMAS = {
  wasi: integrationUpdateSchema('wasi'),
  notion: integrationUpdateSchema('notion'),
  stripe: integrationUpdateSchema('stripe'),
  email: integrationUpdateSchema('email'),
  twilio: integrationUpdateSchema('twilio'),
  meta_app: integrationUpdateSchema('meta_app'),
  elevenlabs: integrationUpdateSchema('elevenlabs'),
} as const

const automation = { body: automationUpdateSchema, response: json(automationSchema) } as const
const integration = { response: json(integrationStatusSchema) } as const

/** Automatizaciones, API keys, webhooks salientes, auditoría, integraciones y monitor. */
export const ADMIN_ROUTE_IO = defineRoutes({
  // Automatizaciones
  'GET /v1/automations': { response: items(automationSchema) },
  'PATCH /v1/automations/:type': automation,
  'PUT /v1/automations/:type': automation,

  // API keys (el secreto se muestra UNA vez: al crear y al rotar)
  'GET /v1/api-keys': { response: items(apiKeySchema) },
  'POST /v1/api-keys': { body: apiKeyCreateSchema, response: created(apiKeyCreatedSchema) },
  'PATCH /v1/api-keys/:id': { body: apiKeyUpdateSchema, response: json(apiKeySchema) },
  'POST /v1/api-keys/:id/rotate': { response: json(apiKeyCreatedSchema) },
  'POST /v1/api-keys/:id/revoke': { response: json(apiKeySchema) },
  'DELETE /v1/api-keys/:id': { response: deleted },

  // Webhooks salientes
  'GET /v1/webhook-endpoints': { response: items(webhookEndpointSchema) },
  'POST /v1/webhook-endpoints': {
    body: webhookEndpointCreateSchema,
    response: created(webhookEndpointCreatedSchema),
  },
  'GET /v1/webhook-endpoints/:id': { response: json(webhookEndpointSchema) },
  'PATCH /v1/webhook-endpoints/:id': {
    body: webhookEndpointUpdateSchema,
    response: json(webhookEndpointSchema),
  },
  'DELETE /v1/webhook-endpoints/:id': { response: deleted },
  'POST /v1/webhook-endpoints/:id/rotate-secret': { response: json(webhookEndpointCreatedSchema) },
  'POST /v1/webhook-endpoints/:id/test': { response: json(webhookDeliverySchema) },
  'GET /v1/webhook-endpoints/:id/deliveries': {
    query: webhookDeliveryListQuerySchema,
    response: page(webhookDeliverySchema),
  },
  'POST /v1/webhook-endpoints/:id/deliveries/:deliveryId/retry': {
    response: json(webhookDeliverySchema),
  },

  // Auditoría
  'GET /v1/audit-log': { query: auditLogListQuerySchema, response: page(auditLogEntrySchema) },

  // Integraciones (los secretos son de solo escritura: la respuesta solo dice cuáles existen)
  'GET /v1/integrations': { response: items(integrationStatusSchema) },
  'GET /v1/integrations/:kind': integration,
  'PUT /v1/integrations/:kind': { bodyByKind: INTEGRATION_UPDATE_SCHEMAS, ...integration },
  'POST /v1/integrations/:kind/test': { response: json(integrationTestResultSchema) },
  'DELETE /v1/integrations/:kind': integration,
  // sincronización con Wasi/Notion
  'GET /v1/integrations/:kind/sync': { response: json(externalSyncSummarySchema) },
  'POST /v1/integrations/:kind/sync': { response: json(externalSyncQueuedSchema) },
  'GET /v1/integrations/sync/properties/:id': { response: json(propertySyncStatusSchema) },
  'POST /v1/integrations/sync/properties/:id': { response: json(externalSyncQueuedSchema) },

  // Monitor
  'GET /v1/monitor/process-logs': {
    query: processLogQuerySchema,
    response: json(processLogPageSchema),
  },
  'GET /v1/monitor/test-runs': { query: testRunQuerySchema, response: json(testRunListSchema) },
  'GET /v1/monitor/tool-health': { response: json(toolHealthSchema) },
  'POST /v1/monitor/chat': {
    body: monitorChatInputSchema,
    response: json(monitorChatResultSchema),
  },
  'POST /v1/monitor/chat/reset': {
    body: monitorChatResetSchema,
    response: json(monitorChatResetResultSchema),
  },
})
