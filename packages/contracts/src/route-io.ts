import type { z } from 'zod'
import { ADMIN_ROUTE_IO } from './route-io/admin'
import { AGENDA_ROUTE_IO } from './route-io/agenda'
import { COPILOT_ROUTE_IO } from './route-io/copilot'
import { INBOX_ROUTE_IO } from './route-io/inbox'
import { INBOX_CHAT_ROUTE_IO } from './route-io/inbox-chat'
import { LEADS_ROUTE_IO } from './route-io/leads'
import { OPERATIONS_ROUTE_IO } from './route-io/operations'
import { PROPERTIES_ROUTE_IO } from './route-io/properties'
import { PUBLIC_ROUTE_IO } from './route-io/public'
import { SETTINGS_ROUTE_IO } from './route-io/settings'
import { TEAM_REPORTS_ROUTE_IO } from './route-io/team-reports'
import type { JsonResponse, RouteIo } from './route-io/types'
import { WHATSAPP_NUMBERS_ROUTE_IO } from './route-io/whatsapp-numbers'
import { API_ROUTE_POLICIES, routePolicyKey } from './route-policies'

export { INTEGRATION_UPDATE_SCHEMAS } from './route-io/admin'
export { PLATFORM_GET_ROUTE_IO } from './route-io/platform'
export { openApiDocumentSchema } from './route-io/public'
export { type DashboardChatHistory, dashboardChatHistorySchema } from './route-io/settings'
export {
  deletedCountSchema,
  type JsonResponse,
  type NonJsonResponse,
  type RouteIo,
  type RouteResponse,
} from './route-io/types'

/*
 * REGISTRO RUTA ⇄ ENTRADA ⇄ SALIDA, al lado de `route-policies.ts` (que dice QUIÉN puede):
 * clave `<MÉTODO> <patrón de Hono>` (la misma de `API_ROUTE_POLICIES`) →
 *   { body?, bodyByKind?, multipart?, query?, response? }
 * con los MISMOS esquemas de contracts que usa la API (`validate('json' | 'query', …)`).
 *
 * Para qué sirve:
 *  - el panel valida lo que envía y lo que recibe con el esquema de la ruta (nada armado a mano:
 *    `routeIo('GET', '/v1/monitor/process-logs').response` trae `hasMore`, crear cita trae
 *    `deduplicated`, Integraciones usa `bodyByKind[kind]`, estricto);
 *  - las pruebas de conformidad de la API (`apps/api/tests/support/route-contracts.ts`) toman
 *    de aquí el esquema de respuesta de TODA ruta GET; las pruebas generadas (P4) recorren los
 *    cuerpos y las consultas declarados (campo extra → 400; payload de cada formulario válido);
 *  - los tipos: `RouteBody<'POST /v1/leads'>`, `RouteQuery<…>`, `RouteData<…>`.
 *
 * Fuera de /v1 solo se declaran el público (/health, /public, openapi). PENDIENTES (sus módulos
 * están en obra en otros paquetes; se declaran al integrarlos): ver `ROUTE_IO_PENDING`.
 */
export const ROUTE_IO = {
  ...PUBLIC_ROUTE_IO,
  ...PROPERTIES_ROUTE_IO,
  ...LEADS_ROUTE_IO,
  ...INBOX_ROUTE_IO,
  ...INBOX_CHAT_ROUTE_IO,
  ...OPERATIONS_ROUTE_IO,
  ...AGENDA_ROUTE_IO,
  ...SETTINGS_ROUTE_IO,
  ...TEAM_REPORTS_ROUTE_IO,
  ...COPILOT_ROUTE_IO,
  ...WHATSAPP_NUMBERS_ROUTE_IO,
  ...ADMIN_ROUTE_IO,
} as const

export type RouteKey = keyof typeof ROUTE_IO
type Entry<K extends RouteKey> = (typeof ROUTE_IO)[K]

/** Cuerpo JSON que acepta la ruta (lo que envía el cliente: entrada del esquema). */
export type RouteBody<K extends RouteKey> =
  Entry<K> extends { body: infer S extends z.ZodType } ? z.input<S> : never
/** Query que acepta la ruta (entrada del esquema). */
export type RouteQuery<K extends RouteKey> =
  Entry<K> extends { query: infer S extends z.ZodType } ? z.input<S> : never
/** `data` de la respuesta JSON de la ruta (salida del esquema). */
export type RouteData<K extends RouteKey> =
  Entry<K> extends { response: JsonResponse<infer S> } ? z.output<S> : never

/**
 * Rutas de `/v1` (con permiso en `API_ROUTE_POLICIES`) que AÚN no declaran su entrada/salida:
 * sus contratos los están cambiando otros paquetes (canales, asistente). Al
 * integrarlos se declaran y salen de aquí; la prueba exige que la lista sea exacta.
 */
export const ROUTE_IO_PENDING: readonly string[] = [
  // Asistente configurable (mutaciones; paquete B del asistente)
  'PUT /v1/assistant/draft',
  'PATCH /v1/assistant/draft/nodes/:node',
  'POST /v1/assistant/draft/discard',
  'POST /v1/assistant/publish',
  'POST /v1/assistant/versions/:id/restore',
  'POST /v1/assistant/test-chat',
  'POST /v1/assistant/test-chat/reset',
  'POST /v1/assistant/knowledge/search-test',
  // Canales de WhatsApp (mutaciones)
  'POST /v1/whatsapp/channels',
  'PATCH /v1/whatsapp/channels/:id',
  'DELETE /v1/whatsapp/channels/:id',
  'POST /v1/whatsapp/channels/:id/default',
  'POST /v1/whatsapp/channels/:id/connect',
  'POST /v1/whatsapp/channels/:id/disconnect',
  'PUT /v1/whatsapp/channels/:id/templates',
  'POST /v1/whatsapp/channels/:id/test',
  // Canales de mensajería (mutaciones)
  'POST /v1/channels',
  'PATCH /v1/channels/:id',
  'DELETE /v1/channels/:id',
  'POST /v1/channels/:id/connect',
  'POST /v1/channels/:id/verify',
  'POST /v1/channels/:id/disconnect',
]

/** Entrada del registro para un método + patrón registrado (o undefined si no se declaró). */
export function routeIo(method: string, pattern: string): RouteIo | undefined {
  return (ROUTE_IO as Readonly<Record<string, RouteIo>>)[routePolicyKey(method, pattern)]
}

/** Rutas de `/v1` con permiso que no están en el registro ni en los pendientes. */
export function routesWithoutIo(): string[] {
  const declared = ROUTE_IO as Readonly<Record<string, RouteIo>>
  return Object.keys(API_ROUTE_POLICIES).filter(
    (k) => !declared[k] && !ROUTE_IO_PENDING.includes(k),
  )
}
