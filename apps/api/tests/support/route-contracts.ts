import { ROUTE_IO, type RouteIo } from '@inmobiliaria/contracts'
import type { z } from 'zod'

/*
 * CONTRATO DE RESPUESTA DE CADA RUTA GET (tarea 7.6). Desde la fuente es el registro
 * `ROUTE_IO` de @inmobiliaria/contracts (ruta ⇄ cuerpo ⇄ consulta ⇄ respuesta, el mismo que usa
 * el panel); aquí solo se agregan los datos PROPIOS de la prueba (consultas de ejemplo).
 *
 * El test `security/contracts-conformance.int.test.ts` recorre TODAS las rutas GET de /v1,
 * /public y /health registradas en la app y FALLA si alguna no está en el registro: toda ruta GET
 * nueva debe declarar en `ROUTE_IO` el esquema de su `data` o, si no responde JSON, por qué
 * (`stream` = SSE, `protocol` = protocolo binario como tus, archivo o imagen).
 *
 * `paginated: true` → además se pide la página 2 con `pageSize=1` y se comprueban los totales.
 * `query` → query mínima para obtener un 2xx (rutas con parámetros obligatorios).
 * `no2xx` → la ruta NO puede responder 2xx en el entorno de prueba (integración externa no
 * configurada, etc.); se documenta el motivo y se exige que responda con el error uniforme.
 * `raw` → la respuesta no va en el sobre `{success,data}` (solo el documento OpenAPI).
 */
export type RouteContract =
  | {
      kind: 'json'
      schema: z.ZodType
      paginated?: boolean
      query?: string
      no2xx?: string
      /** La respuesta NO va en el sobre `{success,data}` (documento OpenAPI). */
      raw?: boolean
    }
  | { kind: 'stream'; reason: string }
  | { kind: 'protocol'; reason: string }

/** Query mínima con la que cada ruta responde 2xx (`{x}` = id que el test rellena). */
const SAMPLE_QUERIES: Readonly<Record<string, string>> = {
  'GET /public/portal/saved': 'ids={propertyId}',
  'GET /v1/properties/media': 'ids={mediaId}',
  'GET /v1/geo/search': 'q=Poblado',
  'GET /v1/geo/reverse': 'lat=6.21&lng=-75.57',
  'GET /v1/geo/nearby': 'lat=6.21&lng=-75.57',
  'GET /v1/appointments/calendar': 'from=2020-01-01T00:00:00.000Z&to=2035-01-01T00:00:00.000Z',
  'GET /v1/appointments/owner-availability': 'propertyId={propertyId}',
  // búsqueda dentro de una conversación (q obligatoria).
  'GET /v1/inbox/:id/search': 'q=hola',
  // hilo de un chat del copiloto (el seed tiene el del grupo de cada inmobiliaria).
  'GET /v1/tenant/copilot/history/thread': 'chat={copilotChat}',
  // versiones de una foto (la URL no tiene que existir: lista vacía con la original).
  'GET /v1/tenant/copilot/photo-versions': 'propertyId={propertyId}&url=%2Fmedia%2Fx.webp',
}

/** Rutas que no pueden responder 2xx en el entorno de prueba (motivo). Hoy ninguna. */
const NO_2XX: Readonly<Record<string, string>> = {
  // el seed solo tiene vías de Evolution; las plantillas aprobadas son de Meta (400).
  // el catálogo de voces llama a ElevenLabs con la clave del cliente (sin clave: 503).
  'GET /v1/assistant/voice/catalog': 'sin clave de ElevenLabs en el entorno de prueba (503)',
  'GET /v1/whatsapp/numbers/:id/routes/:routeId/templates':
    'el seed solo tiene vías de Evolution: las plantillas aprobadas son de Meta (400)',
}

function toContract(key: string, io: RouteIo): RouteContract | null {
  const r = io.response
  if (!r) return null
  if (r.kind === 'stream') return { kind: 'stream', reason: r.reason }
  if (r.kind !== 'json') return { kind: 'protocol', reason: r.reason }
  const query = SAMPLE_QUERIES[key]
  const no2xx = NO_2XX[key]
  return {
    kind: 'json',
    schema: r.schema,
    ...(r.paginated ? { paginated: true } : {}),
    ...(r.raw ? { raw: true } : {}),
    ...(query ? { query } : {}),
    ...(no2xx ? { no2xx } : {}),
  }
}

/** ¿Esta ruta GET entra en el recorrido de conformidad? (/v1, /public y /health). */
export function isConformanceRoute(path: string): boolean {
  return path === '/health' || path.startsWith('/v1/') || path.startsWith('/public/')
}

export const GET_ROUTE_CONTRACTS: Readonly<Record<string, RouteContract>> = Object.fromEntries(
  Object.entries(ROUTE_IO as Readonly<Record<string, RouteIo>>).flatMap(([key, io]) => {
    if (!key.startsWith('GET ') || !isConformanceRoute(key.slice(4))) return []
    const contract = toContract(key, io)
    return contract ? [[key, contract]] : []
  }),
)
