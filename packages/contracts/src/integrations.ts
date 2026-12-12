import { z } from 'zod'
import { isoDateTimeSchema, strictDeep } from './common'
import { INTEGRATION_KINDS, type IntegrationKind, PROPERTY_TYPES } from './enums'
import { voiceCatalogSchema } from './voice'

/*
 * Integraciones por tenant (admin, `integrations:manage`).
 *   GET  /v1/integrations              → { items: IntegrationStatus[] } (las 6, configuradas o no)
 *   GET  /v1/integrations/:kind        → IntegrationStatus
 *   PUT  /v1/integrations/:kind        IntegrationUpdateInput<kind> → IntegrationStatus
 *   POST /v1/integrations/:kind/test   → { ok: boolean, message: string }
 *   DELETE /v1/integrations/:kind      → IntegrationStatus (borra config y secretos del tenant)
 * `config` = datos NO secretos (jsonb, snake_case). `secrets` = solo escritura: se cifran con
 * AES-256-GCM (APP_ENCRYPTION_KEY) en `integration_settings.secrets_encrypted` y nunca se
 * devuelven; la respuesta solo dice qué claves están definidas (`secretsSet`).
 * En PUT, un secreto omitido se conserva y `null` lo borra.
 * Si el tenant no configura algo, puede aplicar la configuración global del servidor
 * (`source: 'env'`), p. ej. SMTP_*. Las claves de IA NO son por inmobiliaria: el Empleado
 * IA usa la cadena de proveedores de la Consola.
 */

export const integrationKindSchema = z.enum(INTEGRATION_KINDS)

export const INTEGRATION_LABELS: Record<IntegrationKind, string> = {
  wasi: 'Wasi (CRM inmobiliario)',
  notion: 'Notion',
  stripe: 'Stripe',
  email: 'Correo (SMTP)',
  twilio: 'Twilio',
  meta_app: 'App de Meta',
  elevenlabs: 'ElevenLabs (voz del Empleado IA)',
}

const secret = z.string().trim().min(1).max(4096).nullable()

/** Columna de una base de Notion (nombre visible + tipo) para mapear campos. */
export const NOTION_COLUMN_TYPES = [
  'title',
  'rich_text',
  'number',
  'select',
  'url',
  'phone_number',
  'email',
  'checkbox',
  'date',
] as const
export const notionColumnSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(NOTION_COLUMN_TYPES),
})
export type NotionColumn = z.infer<typeof notionColumnSchema>

export const WASI_DEFAULT_API_URL = 'https://api.wasi.co/v1'

/** Id de un catálogo de Wasi (tipo, región, ciudad…). */
const wasiId = z.number().int().positive()

/**
 * La URL de Wasi la escribe el tenant y la API la llama (con su token y las fotos): solo https
 * en `wasi.co` o sus subdominios, sin credenciales ni puerto (revisión 6.2, SEC-02: SSRF).
 */
// `URL` existe en Node y en el navegador, pero contracts compila sin los tipos de ninguno de los
// dos: se declara solo la forma que se usa (en ejecución es el `URL` global).
declare const URL: new (
  input: string,
) => { protocol: string; hostname: string; username: string; password: string; port: string }

export function isAllowedWasiApiUrl(value: string): boolean {
  try {
    const u = new URL(value)
    const host = u.hostname.toLowerCase()
    return (
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      (host === 'wasi.co' || host.endsWith('.wasi.co'))
    )
  } catch {
    return false
  }
}

/*
 * SMTP del tenant (SEC-18): la API solo conecta a puertos de envío de correo y a hosts públicos
 * (también por DNS, en `modules/integrations/smtp-guard.ts`, que es la autoridad). El contrato
 * aplica la misma regla de FORMA para que el panel lo diga antes de guardar.
 */
export const SMTP_ALLOWED_PORTS = [25, 465, 587, 2525] as const
export const SMTP_PORT_MESSAGE = `Puerto SMTP no permitido: usa ${SMTP_ALLOWED_PORTS.join(', ')}`
export const SMTP_HOST_MESSAGE =
  'Servidor SMTP no permitido: usa un dominio público (no direcciones privadas ni nombres de red interna)'

const SMTP_INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.intranet']

export function isAllowedSmtpPort(port: number): boolean {
  return (SMTP_ALLOWED_PORTS as readonly number[]).includes(port)
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a = 0, b = 0, c = 0] = octets
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  )
}

/**
 * Forma de un servidor SMTP público: dominio con punto (sin `localhost`, nombres de un solo
 * nivel ni sufijos internos) o IP pública. Sin esquema, usuario, puerto ni ruta.
 */
export function isPublicSmtpHostShape(raw: string): boolean {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (!host || host.length > 253) return false
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number)
    return octets.every((o) => o <= 255) && !isPrivateIpv4(octets)
  }
  if (host.includes(':')) {
    if (!/^[0-9a-f:]+$/.test(host) || !/^[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}$/.test(host)) {
      return false
    }
    // Sin especificar/loopback, ULA (fc00::/7), enlace local (fe80::/10) y multicast.
    return !/^(::1?|f[cd]|fe[89ab]|ff)/.test(host)
  }
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.') || host === 'localhost') return false
  if (SMTP_INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) return false
  return host
    .split('.')
    .every((l) => l.length > 0 && l.length <= 63 && !l.startsWith('-') && !l.endsWith('-'))
}

/** Esquemas por tipo: `config` (visible) y `secrets` (solo escritura). */
export const integrationSchemas = {
  wasi: {
    config: z.object({
      api_url: z
        .url()
        .refine(isAllowedWasiApiUrl, 'Debe ser una URL https de wasi.co')
        .default(WASI_DEFAULT_API_URL),
      id_company: z.string().trim().min(1, 'ID de compañía requerido'),
      /** Ids de catálogo de Wasi por defecto (tipo, país, región, ciudad…) para publicar. */
      defaults: z.record(z.string(), z.number().int().nonnegative()).optional(),
      /** publicación automática (crear, actualizar y retirar al cambiar la propiedad). */
      sync_enabled: z.boolean().optional(),
      /** ciudad (nombre) a la que corresponden `defaults.id_region`/`id_city`. */
      default_city: z.string().trim().max(100).optional(),
      /** tipo de inmueble propio → `id_property_type` de Wasi (sobre el mapeo base). */
      property_types: z.partialRecord(z.enum(PROPERTY_TYPES), wasiId).optional(),
      /** ciudad (nombre, sin importar tildes ni mayúsculas) → ids de Wasi. */
      cities: z
        .record(
          z.string().trim().min(1).max(100),
          z.object({ id_region: wasiId, id_city: wasiId, id_location: wasiId.optional() }),
        )
        .optional(),
    }),
    secrets: z.object({ token: secret }),
  },
  notion: {
    config: z.object({
      /** Base "Portafolio de Propiedades". */
      database_id: z.string().trim().min(10, 'ID de base de datos inválido'),
      /** Base "Propietarios" (relacionada). */
      owners_database_id: z.string().trim().min(10, 'ID de base de datos inválido').optional(),
      /** Propiedad de relación Propiedad → Propietario. */
      relation_property: z.string().trim().min(1).max(100).optional(),
      /** campo de la propiedad → columna de Notion. */
      property_map: z.record(z.string(), notionColumnSchema).optional(),
      owner_map: z.record(z.string(), notionColumnSchema).optional(),
      /** sincronización automática de propiedades y propietarios. */
      sync_enabled: z.boolean().optional(),
    }),
    secrets: z.object({ token: secret }),
  },
  stripe: {
    config: z.object({ publishable_key: z.string().trim().startsWith('pk_').optional() }),
    secrets: z.object({ secret_key: secret, webhook_secret: secret }),
  },
  email: {
    config: z.object({
      // Vacío: solo el mensaje de "requerido" (el panel muestra uno por campo).
      host: z
        .string()
        .trim()
        .min(1, 'Servidor SMTP requerido')
        .refine((h) => h === '' || isPublicSmtpHostShape(h), SMTP_HOST_MESSAGE),
      port: z
        .number(SMTP_PORT_MESSAGE)
        .int(SMTP_PORT_MESSAGE)
        .refine(isAllowedSmtpPort, SMTP_PORT_MESSAGE)
        .default(587),
      secure: z.boolean().default(false),
      user: z.string().trim().optional(),
      from: z.string().trim().min(3, 'Remitente requerido'),
    }),
    secrets: z.object({ pass: secret }),
  },
  twilio: {
    config: z.object({
      account_sid: z
        .string()
        .trim()
        .regex(/^AC[0-9a-fA-F]{32}$/, 'Account SID inválido'),
    }),
    secrets: z.object({ auth_token: secret }),
  },
  meta_app: {
    config: z.object({
      app_id: z
        .string()
        .trim()
        .regex(/^\d{5,30}$/, 'App ID inválido'),
      graph_version: z
        .string()
        .trim()
        .regex(/^v\d+\.\d+$/, 'Versión inválida (p. ej. v23.0)')
        .default('v23.0'),
    }),
    secrets: z.object({ app_secret: secret }),
  },
  elevenlabs: {
    /** `key_last4`: últimos 4 caracteres de la clave (lo escribe la API, no el panel). */
    config: z.object({ key_last4: z.string().max(4).optional() }),
    secrets: z.object({ api_key: secret }),
  },
} as const satisfies Record<IntegrationKind, { config: z.ZodType; secrets: z.ZodObject }>

/**
 * Cuerpo de `PUT /v1/integrations/:kind` para un tipo concreto. ESTRICTO en profundidad:
 * una clave que el tipo no declara (arriba, en `config`, en sus sub-objetos o en `secrets`) es
 * "Campo no reconocido", nunca se descarta en silencio. (Los esquemas de `integrationSchemas`
 * siguen tolerantes: los usa la API para LEER la configuración guardada.)
 */
export function integrationUpdateSchema<K extends IntegrationKind>(kind: K) {
  const s = integrationSchemas[kind]
  return strictDeep(
    z.object({
      enabled: z.boolean().optional(),
      config: s.config.optional(),
      secrets: s.secrets.partial().optional(),
    }),
  )
}
export type IntegrationUpdateInput<K extends IntegrationKind> = z.infer<
  ReturnType<typeof integrationUpdateSchema<K>>
>

export const integrationStatusSchema = z.object({
  kind: integrationKindSchema,
  label: z.string(),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
  /** Claves de `secrets` con valor guardado (nunca el valor). */
  secretsSet: z.array(z.string()),
  /** Lista para usarse (habilitada y con lo necesario). */
  configured: z.boolean(),
  /** De dónde sale la configuración efectiva. */
  source: z.enum(['tenant', 'env', 'none']),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type IntegrationStatus = z.infer<typeof integrationStatusSchema>

export const integrationTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  /** ElevenLabs: saldo y voces de la cuenta cuando la prueba sale bien. */
  voice: voiceCatalogSchema.optional(),
})
export type IntegrationTestResult = z.infer<typeof integrationTestResultSchema>
