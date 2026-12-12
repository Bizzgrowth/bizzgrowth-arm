import { z } from 'zod'
import { API_KEY_DEFAULT_RATE_LIMIT, API_KEY_MAX_RATE_LIMIT, apiKeyScopeSchema } from './api-keys'
import { type ErrorCode, isoDateTimeSchema, uuidSchema } from './common'

/*
 * Tipos, etiquetas y límites de la API pública (integraciones propias del cliente con API key).
 * El registro de operaciones está en `public-api-operations.ts`; los ayudantes (autorizar,
 * cuerpo estricto, ejemplos) en `public-api.ts` y `public-api-examples.ts`.
 */

/** URL base de producción (dominio de la plataforma). En otros entornos: `<origen>/api`. */
export const PUBLIC_API_PRODUCTION_URL = 'https://arm.example.com/api'

/**
 * Límites por minuto que aplica la API a una petición con API key (ventana de 60 s). Se suman:
 * el efectivo es el MENOR. Deben coincidir con `RATE_LIMIT_MAX` / `RATE_LIMIT_TENANT_MAX` de
 * `apps/api/src/config/constants.ts` (la prueba del OpenAPI lo comprueba).
 */
export const PUBLIC_API_RATE_LIMITS = {
  windowSeconds: 60,
  /** Límite propio de una clave nueva (se cambia al crearla o editarla). */
  keyDefault: API_KEY_DEFAULT_RATE_LIMIT,
  keyMax: API_KEY_MAX_RATE_LIMIT,
  /** Por dirección IP de origen (IPv6 por /64). */
  ipPerMinute: 120,
  /** Por inmobiliaria, compartido con el panel y con todas sus claves. */
  tenantPerMinute: 600,
} as const

export const apiWhoamiSchema = z.object({
  tenant: z.object({ id: uuidSchema, name: z.string(), slug: z.string() }),
  /** `api_key` si la petición usa una API key; `session` si es un usuario con sesión. */
  via: z.enum(['session', 'api_key']),
  role: z.enum(['admin', 'agent', 'read_only']),
  apiKey: z
    .object({
      id: uuidSchema,
      name: z.string(),
      scopes: z.array(apiKeyScopeSchema),
      rateLimitPerMinute: z.number().int(),
      expiresAt: isoDateTimeSchema.nullable(),
    })
    .nullable(),
})
export type ApiWhoami = z.infer<typeof apiWhoamiSchema>

export type PublicApiMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
export type PublicApiScope = 'read' | 'write'

export const PUBLIC_API_TAGS = [
  'Cuenta',
  'Propiedades',
  'Propietarios',
  'Leads',
  'Conversaciones',
  'Citas',
  'Escalaciones',
] as const
export type PublicApiTag = (typeof PUBLIC_API_TAGS)[number]

/** Error de negocio propio de una operación (además de 400/401/403/404/429, comunes a todas). */
export interface PublicApiError {
  status: 402 | 409 | 422
  code: ErrorCode
  description: string
}

export interface PublicApiOperation {
  /** operationId estable (camelCase). */
  id: string
  method: PublicApiMethod
  /** Ruta con parámetros entre llaves (`/v1/properties/{id}`). */
  path: string
  tag: PublicApiTag
  summary: string
  description?: string
  /** Scope mínimo: `read` para GET, `write` para escrituras. */
  scope: PublicApiScope
  query?: z.ZodType
  body?: z.ZodType
  response: z.ZodType
  /** Código de éxito (200 por defecto). */
  status?: 200 | 201
  /** Crear idempotente: responde 200 (en vez de 201) con `deduplicated: true` y este motivo. */
  deduplicated?: string
  /** Errores de negocio de la operación (los genéricos los añade el documento). */
  errors?: readonly PublicApiError[]
  /** Ejemplo de cuerpo (válido para el esquema ESTRICTO; obligatorio si hay cuerpo). */
  example?: Record<string, unknown>
  /** Ejemplo de consulta para listas (válido para `query`). */
  queryExample?: Record<string, string>
}
