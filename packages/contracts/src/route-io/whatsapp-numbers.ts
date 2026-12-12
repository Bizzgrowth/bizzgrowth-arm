import {
  activeRouteSchema,
  confirmDeleteSchema,
  metaDiscoverSchema,
  metaDiscoverySchema,
  metaEmbeddedSignupSchema,
  metaNumberConnectSchema,
  metaTemplatesStateSchema,
  numberConnectResultSchema,
  numberCreateSchema,
  numberDeleteResultSchema,
  numberListQuerySchema,
  numberQrConnectSchema,
  numberUpdateSchema,
  routeStatusSchema,
  whatsappNumberSchema,
  whatsappOverviewSchema,
} from '../whatsapp-numbers'
import { created, defineRoutes, items, json } from './types'

const number = json(whatsappNumberSchema)
const connectResult = json(numberConnectResultSchema)
const deleteResult = json(numberDeleteResultSchema)

/**
 * Bandejas de WhatsApp: números con sus vías (QR/Evolution, Meta, Twilio). Lectura
 * `whatsapp:read`; el resto `whatsapp:manage` (ver `route-policies.ts`). Las tres acciones son
 * distintas: CONECTAR (`connect`, `meta/connect`), DESVINCULAR (`unlink`) y BORRAR (`DELETE`, con
 * `{ confirm: true }` en el cuerpo: una bandeja con historial se ARCHIVA).
 */
export const WHATSAPP_NUMBERS_ROUTE_IO = defineRoutes({
  'GET /v1/whatsapp/overview': { response: json(whatsappOverviewSchema) },
  'GET /v1/whatsapp/numbers': {
    query: numberListQuerySchema,
    response: items(whatsappNumberSchema),
  },
  'POST /v1/whatsapp/numbers': {
    body: numberCreateSchema,
    response: created(numberConnectResultSchema),
  },
  'GET /v1/whatsapp/numbers/:id': { response: number },
  'PATCH /v1/whatsapp/numbers/:id': { body: numberUpdateSchema, response: number },
  'DELETE /v1/whatsapp/numbers/:id': { body: confirmDeleteSchema, response: deleteResult },
  'POST /v1/whatsapp/numbers/:id/connect': { body: numberQrConnectSchema, response: connectResult },
  'POST /v1/whatsapp/numbers/:id/active-route': { body: activeRouteSchema, response: number },
  'GET /v1/whatsapp/numbers/:id/routes/:routeId/status': { response: json(routeStatusSchema) },
  'POST /v1/whatsapp/numbers/:id/routes/:routeId/unlink': { response: json(routeStatusSchema) },
  'DELETE /v1/whatsapp/numbers/:id/routes/:routeId': {
    body: confirmDeleteSchema,
    response: deleteResult,
  },
  'GET /v1/whatsapp/numbers/:id/routes/:routeId/templates': {
    response: json(metaTemplatesStateSchema),
  },
  'POST /v1/whatsapp/numbers/:id/routes/:routeId/templates/sync': {
    response: json(metaTemplatesStateSchema),
  },
  'POST /v1/whatsapp/meta/discover': {
    body: metaDiscoverSchema,
    response: json(metaDiscoverySchema),
  },
  'POST /v1/whatsapp/meta/connect': { body: metaNumberConnectSchema, response: connectResult },
  'POST /v1/whatsapp/meta/embedded-signup': {
    body: metaEmbeddedSignupSchema,
    response: connectResult,
  },
})
