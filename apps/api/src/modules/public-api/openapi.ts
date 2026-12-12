import {
  apiErrorSchema,
  ERROR_CODES,
  PUBLIC_API_OPERATIONS,
  PUBLIC_API_PRODUCTION_URL,
  PUBLIC_API_RATE_LIMITS,
  PUBLIC_API_TAGS,
  type PublicApiOperation,
  publicApiBodySchema,
  publicApiCurl,
  publicApiFetch,
  webhookEventSchema,
} from '@inmobiliaria/contracts'
import { z } from 'zod'
import { WEBHOOKS_INTRO, webhookOperations } from './openapi-webhooks'

/*
 * Documento OpenAPI 3.1 de la API pública, generado desde el registro
 * `PUBLIC_API_OPERATIONS` y los esquemas Zod de `@inmobiliaria/contracts` (una sola fuente:
 * lo que se documenta es lo que la API valida y lo que la API key puede invocar). Los cuerpos
 * se documentan ESTRICTOS (`additionalProperties: false`), como los exige la API con API key.
 * Prueba: `tests/modules/public-api/openapi.test.ts` (registro ⇄ ROUTE_IO ⇄ documento).
 */

type JsonSchema = Record<string, unknown>

const toSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    target: 'draft-2020-12',
  }) as JsonSchema
  return rest
}

const envelope = (data: JsonSchema): JsonSchema => ({
  type: 'object',
  required: ['success', 'data'],
  properties: { success: { const: true }, data },
})

/** Parámetros de query a partir de un z.object (cada propiedad del JSON Schema de entrada). */
function queryParameters(op: PublicApiOperation): JsonSchema[] {
  if (!op.query) return []
  const json = toSchema(op.query, 'input')
  const props = (json.properties ?? {}) as Record<string, JsonSchema>
  const required = new Set((json.required as string[] | undefined) ?? [])
  return Object.entries(props).map(([name, s]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: s,
    ...(typeof s.description === 'string' ? { description: s.description } : {}),
    ...(op.queryExample?.[name] !== undefined ? { example: op.queryExample[name] } : {}),
  }))
}

const pathParameters = (path: string): JsonSchema[] =>
  [...path.matchAll(/\{([^}]+)\}/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  }))

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
})

/** Errores de negocio de la operación agrupados por código HTTP (dos 409 → una descripción). */
function businessErrors(op: PublicApiOperation): Record<string, unknown> {
  const byStatus = new Map<number, string[]>()
  for (const e of op.errors ?? []) {
    byStatus.set(e.status, [...(byStatus.get(e.status) ?? []), `\`${e.code}\`: ${e.description}`])
  }
  return Object.fromEntries(
    [...byStatus].map(([status, lines]) => [String(status), errorResponse(lines.join(' · '))]),
  )
}

function operation(op: PublicApiOperation, serverUrl: string): JsonSchema {
  const parameters = [...pathParameters(op.path), ...queryParameters(op)]
  const status = String(op.status ?? 200)
  const body = publicApiBodySchema(op)
  const success = {
    content: { 'application/json': { schema: envelope(toSchema(op.response, 'output')) } },
  }
  return {
    operationId: op.id,
    tags: [op.tag],
    summary: op.summary,
    ...(op.description ? { description: op.description } : {}),
    'x-scope': op.scope,
    security: [{ apiKey: [] }],
    ...(parameters.length ? { parameters } : {}),
    ...(body
      ? {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: toSchema(body, 'input'),
                ...(op.example ? { example: op.example } : {}),
              },
            },
          },
        }
      : {}),
    responses: {
      [status]: { description: status === '201' ? 'Creado' : 'Éxito', ...success },
      ...(op.deduplicated ? { '200': { description: op.deduplicated, ...success } } : {}),
      ...(body || op.query
        ? {
            '400': errorResponse(
              'VALIDATION_ERROR: un campo no cumple el esquema o no existe ("Campo no reconocido: x"); `details` lista cada problema.',
            ),
          }
        : {}),
      '401': errorResponse('UNAUTHORIZED: API key ausente, inválida, revocada o vencida.'),
      '403': errorResponse(
        'FORBIDDEN: la clave no tiene el permiso (p. ej. una clave de solo lectura que escribe).',
      ),
      ...(op.path.includes('{')
        ? { '404': errorResponse('NOT_FOUND: no existe en tu inmobiliaria.') }
        : {}),
      ...businessErrors(op),
      '429': errorResponse('RATE_LIMITED: límite de peticiones; reintenta tras `Retry-After` s.'),
    },
    'x-codeSamples': [
      { lang: 'Shell', label: 'curl', source: publicApiCurl(op, serverUrl) },
      { lang: 'JavaScript', label: 'JavaScript', source: publicApiFetch(op, serverUrl) },
    ],
  }
}

const L = PUBLIC_API_RATE_LIMITS

const INTRO = [
  'API para integrar tus sistemas (sitio web, CRM, formularios) con tu inmobiliaria.',
  '',
  `**URL base:** \`${PUBLIC_API_PRODUCTION_URL}\` (todas las rutas empiezan por \`/v1\`).`,
  '',
  '**Autenticación:** crea una API key en Configuración → API keys y envíala en la cabecera',
  '`Authorization: Bearer imb_…`. La clave solo accede a los datos de tu inmobiliaria y actúa en',
  'nombre de quien la creó. Prueba la conexión con `GET /v1/whoami`.',
  '',
  '**Permisos:** `read` permite solo consultas (GET); `write` y `*` permiten además crear y',
  'actualizar. Ninguna clave administra usuarios, facturación, integraciones ni claves: esas',
  'rutas responden 404 con API key.',
  '',
  '**Cuerpos estrictos:** envía solo los campos documentados; uno desconocido responde 400',
  '`VALIDATION_ERROR` ("Campo no reconocido: x") en vez de ignorarse. En los PATCH solo cambian',
  'los campos que envíes.',
  '',
  `**Límites (por minuto):** el de tu clave (${L.keyDefault} por defecto, configurable hasta`,
  `${L.keyMax}), ${L.ipPerMinute} por IP de origen y ${L.tenantPerMinute} por inmobiliaria`,
  '(compartido con el panel). Rige el menor. Cabeceras `RateLimit-Limit` y',
  '`RateLimit-Remaining`; al superarlo, 429 `RATE_LIMITED` con `Retry-After` (segundos).',
  '',
  '**Respuestas:** éxito `{ success: true, data }`; error',
  '`{ success: false, error: { code, message, details? } }` (mensajes en español). Listas',
  'paginadas con `page` y `pageSize`: `{ items, total, page, pageSize, totalPages }`. Fechas en',
  'ISO 8601 (UTC) y dinero como número (la moneda va en `currency`).',
  '',
  ...WEBHOOKS_INTRO,
]

export function buildOpenApiDocument(opts: { serverUrl: string; version: string }) {
  const serverUrl = opts.serverUrl.replace(/\/+$/, '')
  const paths: Record<string, Record<string, JsonSchema>> = {}
  for (const op of PUBLIC_API_OPERATIONS) {
    paths[op.path] ??= {}
    const entry = paths[op.path]
    if (entry) entry[op.method.toLowerCase()] = operation(op, serverUrl)
  }
  const servers =
    serverUrl === PUBLIC_API_PRODUCTION_URL
      ? [{ url: serverUrl, description: 'Producción' }]
      : [
          { url: serverUrl, description: 'Este servidor' },
          { url: PUBLIC_API_PRODUCTION_URL, description: 'Producción' },
        ]
  return {
    openapi: '3.1.0',
    info: {
      title: 'API de Bizzgrowth ARM',
      version: opts.version,
      description: INTRO.join('\n'),
    },
    servers,
    tags: [...PUBLIC_API_TAGS, 'Webhooks'].map((name) => ({ name })),
    security: [{ apiKey: [] }],
    paths,
    webhooks: webhookOperations(),
    components: {
      securitySchemes: {
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'imb_<64 hex>',
          description: 'API key de tu inmobiliaria (Configuración → API keys).',
        },
      },
      schemas: {
        WebhookEvent: toSchema(webhookEventSchema, 'output'),
        Error: {
          ...toSchema(apiErrorSchema, 'output'),
          properties: {
            success: { const: false },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', enum: [...ERROR_CODES] },
                message: { type: 'string' },
                details: {},
              },
            },
          },
        },
      },
    },
  }
}
