import type { z } from 'zod'
import { strictDeep } from './common'
import { PUBLIC_API_OPERATIONS } from './public-api-operations'
import type { PublicApiOperation, PublicApiScope } from './public-api-types'

export * from './public-api-examples'
export * from './public-api-operations'
export * from './public-api-types'

/*
 * API pública de la plataforma (integraciones propias del cliente con API key).
 *
 * Autenticación: `Authorization: Bearer imb_…` (clave creada en Configuración → API keys).
 * La clave actúa en nombre de quien la creó y con el alcance de sus scopes:
 *   - `read`        → solo GET (equivale al rol read_only).
 *   - `write` / `*` → GET + escrituras de operación diaria (equivale al rol agent; nunca admin).
 * Solo las operaciones de `PUBLIC_API_OPERATIONS` aceptan API key; el resto de `/v1/*`
 * responde el 404 genérico con una clave (siguen disponibles con sesión de usuario).
 * Cuerpos ESTRICTOS: con API key, un campo que la operación no declara → 400 VALIDATION_ERROR
 * ("Campo no reconocido: x"), nunca se descarta en silencio (`publicApiBodySchema`).
 * Límites (`PUBLIC_API_RATE_LIMITS`): el de la clave, por IP y por inmobiliaria (429
 * `RATE_LIMITED` + `Retry-After`). Aislamiento: la clave solo ve datos de SU tenant (API + RLS).
 *
 *   GET /v1/openapi.json  → documento OpenAPI 3.1 generado desde este registro (público)
 *   GET /v1/whoami        → ApiWhoami (sesión o API key)
 */

const compiled = PUBLIC_API_OPERATIONS.map((op) => ({
  op,
  re: new RegExp(`^${op.path.replace(/\{[^}]+\}/g, '[^/]+')}/?$`),
}))

/** Operación pública que corresponde a un método + ruta real (`/v1/leads/123`), o null. */
export function matchPublicApiOperation(method: string, path: string): PublicApiOperation | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase()
  return compiled.find((x) => x.op.method === m && x.re.test(path))?.op ?? null
}

/** Patrón de Hono (`/v1/leads/:id`) de una operación pública (`/v1/leads/{id}`). */
export function publicApiRoutePattern(op: PublicApiOperation): string {
  return op.path.replace(/\{([^}]+)\}/g, ':$1')
}

const byPattern = new Map<string, PublicApiOperation>(
  PUBLIC_API_OPERATIONS.map((op) => [`${op.method} ${publicApiRoutePattern(op)}`, op]),
)

/**
 * Operación pública registrada para una ruta de Hono ya resuelta (método + patrón, p. ej.
 * `GET` + `/v1/leads/:id`), o null si la ruta no admite API key. HEAD cuenta como GET.
 */
export function publicApiOperationForRoute(
  method: string,
  pattern: string,
): PublicApiOperation | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase()
  return byPattern.get(`${m} ${pattern}`) ?? null
}

/** ¿Los scopes de la clave cubren el scope requerido? (`*` = todo; `write` incluye lectura). */
export function apiKeyScopesAllow(scopes: readonly string[], required: PublicApiScope): boolean {
  if (scopes.includes('*') || scopes.includes('write')) return true
  return required === 'read' && scopes.includes('read')
}

const strictBodies = new Map<string, z.ZodType>()

/**
 * Cuerpo ESTRICTO de una operación (en profundidad: ninguna clave no declarada, también en
 * objetos anidados). Lo exige la API con API key y lo documenta el OpenAPI
 * (`additionalProperties: false`). Null si la operación no lleva cuerpo.
 */
export function publicApiBodySchema(op: PublicApiOperation): z.ZodType | null {
  if (!op.body) return null
  let schema = strictBodies.get(op.id)
  if (!schema) {
    schema = strictDeep(op.body)
    strictBodies.set(op.id, schema)
  }
  return schema
}
