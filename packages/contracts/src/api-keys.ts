import { z } from 'zod'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalText,
  uuidSchema,
} from './common'
import { API_KEY_SCOPES } from './enums'

/*
 * Claves API M2M por tenant (integraciones propias del cliente; el servicio de IA usa una
 * credencial de servicio aparte, ver docs/api/ai-service.md).
 *   GET    /v1/api-keys               → { items: ApiKey[] }       (admin, `api_keys:manage`)
 *   POST   /v1/api-keys               ApiKeyCreateInput → 201 ApiKeyCreated (la clave se muestra UNA vez)
 *   PATCH  /v1/api-keys/:id           ApiKeyUpdateInput → ApiKey (nombre, scopes, límite, vencimiento)
 *   POST   /v1/api-keys/:id/rotate    → ApiKeyCreated (nuevo secreto UNA vez; el anterior deja de servir)
 *   POST   /v1/api-keys/:id/revoke    → ApiKey (is_active=false)
 *   DELETE /v1/api-keys/:id           → Deleted
 * Formato: `imb_` + 64 hex (32 bytes aleatorios). Se guarda SHA-256 hex (64) y `keyPrefix` =
 * los 8 caracteres hex siguientes a `imb_` (para mostrar `imb_<prefijo>…`).
 * Uso: cabecera `Authorization: Bearer imb_…` en `/v1/*`, SOLO en las operaciones de
 * `public-api.ts` (el bot-gateway `/internal/bot/*` no acepta API keys: SEC-05).
 * Scopes: `read` (solo GET), `write` y `*` (lectura + escritura).
 * La clave actúa en nombre de quien la creó: si ese usuario se desactiva o elimina, deja de servir.
 */

export const API_KEY_PREFIX = 'imb_'
export const API_KEY_RE = /^imb_[0-9a-f]{64}$/

/** Peticiones por minuto de una clave nueva y máximo configurable. */
export const API_KEY_DEFAULT_RATE_LIMIT = 60
export const API_KEY_MAX_RATE_LIMIT = 1000

export const apiKeyScopeSchema = z.enum(API_KEY_SCOPES)
export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>

export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1, 'Escribe un nombre para la API key').max(80),
  label: optionalText(200),
  scopes: z.array(apiKeyScopeSchema).min(1).default(['read', 'write']),
  rateLimitPerMinute: z.coerce
    .number()
    .int()
    .min(1)
    .max(API_KEY_MAX_RATE_LIMIT)
    .default(API_KEY_DEFAULT_RATE_LIMIT),
  expiresAt: isoDateTimeSchema.nullable().optional(),
})
export type ApiKeyCreateInput = z.infer<typeof apiKeyCreateSchema>

export const apiKeyUpdateSchema = z
  .object({
    name: apiKeyCreateSchema.shape.name,
    label: optionalText(200),
    scopes: z.array(apiKeyScopeSchema).min(1),
    rateLimitPerMinute: z.coerce.number().int().min(1).max(API_KEY_MAX_RATE_LIMIT),
    expiresAt: isoDateTimeSchema.nullable(),
  })
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type ApiKeyUpdateInput = z.infer<typeof apiKeyUpdateSchema>

export const apiKeySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  label: z.string().nullable(),
  keyPrefix: z.string(),
  scopes: z.array(apiKeyScopeSchema),
  isActive: z.boolean(),
  rateLimitPerMinute: z.number().int(),
  lastUsedAt: isoDateTimeSchema.nullable(),
  expiresAt: isoDateTimeSchema.nullable(),
  createdBy: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
})
export type ApiKey = z.infer<typeof apiKeySchema>

export const apiKeyCreatedSchema = apiKeySchema.extend({
  /** Clave completa en claro: solo en esta respuesta. */
  key: z.string().regex(API_KEY_RE),
})
export type ApiKeyCreated = z.infer<typeof apiKeyCreatedSchema>
