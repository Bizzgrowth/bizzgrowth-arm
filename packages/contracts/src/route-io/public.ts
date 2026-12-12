import { z } from 'zod'
import {
  geoAreaQuerySchema,
  geoAreaResultSchema,
  geoNearbyQuerySchema,
  geoNearbyResultSchema,
  geoReverseQuerySchema,
  geoReverseResultSchema,
  geoSearchQuerySchema,
  geoSearchResultSchema,
  publicNearbyQuerySchema,
} from '../geo'
import { healthSchema } from '../health'
import { apiWhoamiSchema } from '../public-api'
import {
  partnerRequestInputSchema,
  partnerRequestResultSchema,
  portalHighlightsQuerySchema,
  portalHighlightsSchema,
  portalMapPointSchema,
  portalPropertyPageSchema,
  portalPropertyQuerySchema,
  publicPropertyPageSchema,
  publicPropertyQuerySchema,
  publicPropertySchema,
  publicTenantSchema,
} from '../public-catalog'
import { portalSavedQuerySchema, portalSavedResultSchema } from '../public-saved'
import { publicSimilarSchema } from '../public-similar'
import { defineRoutes, json, nonJson } from './types'

/** Documento OpenAPI (no va en el sobre `{success,data}`): lo esencial; el resto es libre. */
export const openApiDocumentSchema = z.looseObject({
  openapi: z.string().startsWith('3.1'),
  info: z.looseObject({ title: z.string(), version: z.string() }),
  paths: z.record(z.string(), z.unknown()),
})

/** Datos legales del operador (`GET /public/legal-company`): cada campo es texto o null. */
export const legalConfigSchema = z.object({
  company: z.object({
    razonSocial: z.string().nullable(),
    registro: z.string().nullable(),
    domicilio: z.string().nullable(),
    ciudad: z.string().nullable(),
    jurisdiccion: z.string().nullable(),
    correoDatos: z.string().nullable(),
    telefono: z.string().nullable(),
  }),
  reviewed: z.boolean(),
})

/** Salud, catálogo y portal públicos, sesión (SSE, whoami) y mapas. */
export const PUBLIC_ROUTE_IO = defineRoutes({
  'GET /health': { response: json(healthSchema) },
  'GET /v1/openapi.json': { response: json(openApiDocumentSchema, { raw: true }) },
  'GET /public/legal-company': { response: json(legalConfigSchema) },

  // Catálogo por inmobiliaria
  'GET /public/catalog/:slug': { response: json(publicTenantSchema) },
  'GET /public/catalog/:slug/properties': {
    query: publicPropertyQuerySchema,
    response: json(publicPropertyPageSchema, { paginated: true }),
  },
  'GET /public/catalog/:slug/properties/:id': { response: json(publicPropertySchema) },
  'GET /public/catalog/:slug/properties/:id/nearby': {
    query: publicNearbyQuerySchema,
    response: json(geoNearbyResultSchema),
  },
  // Inmuebles similares de la ficha.
  'GET /public/catalog/:slug/properties/:id/similar': { response: json(publicSimilarSchema) },
  'POST /public/catalog/:slug/properties/:id/view': {
    response: nonJson('empty', 'suma una vista (P-1); sin cuerpo', 204),
  },

  // Portal
  'GET /public/portal/properties': {
    query: portalPropertyQuerySchema,
    response: json(portalPropertyPageSchema, { paginated: true }),
  },
  'GET /public/portal/map': {
    query: portalPropertyQuerySchema,
    response: json(z.array(portalMapPointSchema)),
  },
  // Inicio curado del portal (ciudades, destacados, recién publicados).
  'GET /public/portal/highlights': {
    query: portalHighlightsQuerySchema,
    response: json(portalHighlightsSchema),
  },
  // Guardados del portal: solo confirma cuáles siguen publicados.
  'GET /public/portal/saved': {
    query: portalSavedQuerySchema,
    response: json(portalSavedResultSchema),
  },
  'POST /public/portal/partner-requests': {
    body: partnerRequestInputSchema,
    response: json(partnerRequestResultSchema, { status: 202 }),
  },

  // Sesión
  'GET /v1/events': {
    response: nonJson('stream', 'SSE (text/event-stream), contrato en realtime.ts'),
  },
  'GET /v1/whoami': { response: json(apiWhoamiSchema) },

  // Mapas
  'GET /v1/geo/search': { query: geoSearchQuerySchema, response: json(geoSearchResultSchema) },
  'GET /v1/geo/reverse': { query: geoReverseQuerySchema, response: json(geoReverseResultSchema) },
  'GET /v1/geo/nearby': { query: geoNearbyQuerySchema, response: json(geoNearbyResultSchema) },
  'GET /v1/geo/area': { query: geoAreaQuerySchema, response: json(geoAreaResultSchema) },
})
