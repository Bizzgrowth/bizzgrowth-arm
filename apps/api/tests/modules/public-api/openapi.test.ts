import {
  API_ROUTE_POLICIES,
  apiKeyCreateSchema,
  PUBLIC_API_OPERATIONS,
  PUBLIC_API_PRODUCTION_URL,
  PUBLIC_API_RATE_LIMITS,
  type PublicApiOperation,
  publicApiBodySchema,
  publicApiRoutePattern,
  routeIo,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { API_CONSTANTS } from '../../../src/config/constants'
import { buildOpenApiDocument } from '../../../src/modules/public-api/openapi'

/*
 * El documento OpenAPI publicado ES el registro `PUBLIC_API_OPERATIONS`, y el registro usa los
 * MISMOS esquemas que la API valida en cada ruta (`ROUTE_IO`). Si alguien cambia un
 * contrato, agrega una ruta pública o toca un límite sin actualizar el resto, esto falla.
 */

type Json = Record<string, unknown>
type Doc = {
  servers: { url: string }[]
  info: { description: string }
  paths: Record<string, Record<string, Json>>
}

const doc = buildOpenApiDocument({
  serverUrl: PUBLIC_API_PRODUCTION_URL,
  version: '0.0.0-test',
}) as unknown as Doc
const jsonOf = (s: z.ZodType | undefined, io: 'input' | 'output' = 'input') =>
  s ? JSON.stringify(z.toJSONSchema(s, { io, unrepresentable: 'any' })) : null
const key = (op: PublicApiOperation) => `${op.method} ${publicApiRoutePattern(op)}`
const entryOf = (op: PublicApiOperation) => doc.paths[op.path]?.[op.method.toLowerCase()] as Json

/** Recorre un JSON Schema: cada objeto con `properties` debe cerrar `additionalProperties`. */
function openObjects(schema: unknown, path = '$'): string[] {
  if (!schema || typeof schema !== 'object') return []
  const s = schema as Json
  const own = s.type === 'object' && s.properties && s.additionalProperties !== false ? [path] : []
  return [
    ...own,
    ...Object.entries(s).flatMap(([k, v]) =>
      Array.isArray(v)
        ? v.flatMap((x, i) => openObjects(x, `${path}.${k}[${i}]`))
        : openObjects(v, `${path}.${k}`),
    ),
  ]
}

describe('OpenAPI de la API pública ⇄ registro ⇄ ROUTE_IO', () => {
  it('documenta EXACTAMENTE las operaciones del registro (ni una más, ni una menos)', () => {
    const documented = Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`),
    )
    expect(documented.sort()).toEqual(
      PUBLIC_API_OPERATIONS.map((o) => `${o.method} ${o.path}`).sort(),
    )
    for (const op of PUBLIC_API_OPERATIONS) expect(entryOf(op).operationId).toBe(op.id)
  })

  it('cada operación existe en la API con permiso declarado y su entrada de ROUTE_IO', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      expect(API_ROUTE_POLICIES[key(op)], key(op)).toBeDefined()
      expect(routeIo(op.method, publicApiRoutePattern(op)), key(op)).toBeDefined()
    }
  })

  it('cuerpo, consulta, respuesta y código de éxito = los de ROUTE_IO (lo que valida la ruta)', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      const io = routeIo(op.method, publicApiRoutePattern(op))
      const response = io?.response?.kind === 'json' ? io.response : undefined
      expect(jsonOf(op.body), `${key(op)} cuerpo`).toBe(jsonOf(io?.body))
      expect(jsonOf(op.query), `${key(op)} consulta`).toBe(jsonOf(io?.query))
      expect(jsonOf(op.response, 'output'), `${key(op)} respuesta`).toBe(
        jsonOf(response?.schema, 'output'),
      )
      expect(op.status ?? 200, `${key(op)} código`).toBe(response?.status ?? 200)
      // Crear deduplicado (200) solo donde la respuesta trae `deduplicated`.
      const shape = (op.response as unknown as { shape?: Record<string, unknown> }).shape
      expect(Boolean(op.deduplicated), `${key(op)} deduplicado`).toBe(
        Boolean(shape && 'deduplicated' in shape),
      )
    }
  })

  it('el documento usa esos esquemas: cuerpos ESTRICTOS (additionalProperties: false)', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      const entry = entryOf(op)
      const body = (entry.requestBody as { content: Record<string, { schema: Json }> } | undefined)
        ?.content['application/json']?.schema
      if (!op.body) {
        expect(body, key(op)).toBeUndefined()
        continue
      }
      const strict = publicApiBodySchema(op) as z.ZodType
      const { $schema: _s, ...expected } = z.toJSONSchema(strict, {
        io: 'input',
        unrepresentable: 'any',
        target: 'draft-2020-12',
      }) as Json
      expect(body, key(op)).toEqual(expected)
      expect(openObjects(body), key(op)).toEqual([])
      // Campo desconocido = 400, también anidado.
      expect(strict.safeParse({ ...op.example, campoInventado: 1 }).success, key(op)).toBe(false)
    }
  })

  it('cada escritura con cuerpo trae un ejemplo válido para el esquema estricto', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      if (!op.body) {
        expect(op.example, op.id).toBeUndefined()
        continue
      }
      expect(op.example, op.id).toBeDefined()
      const r = publicApiBodySchema(op)?.safeParse(op.example)
      expect(r?.success, `${op.id}: ${JSON.stringify(r?.error?.issues)}`).toBe(true)
      if (op.queryExample) expect(op.query?.safeParse(op.queryExample).success, op.id).toBe(true)
    }
  })

  it('respuestas de error: comunes + las de negocio de cada operación', () => {
    for (const op of PUBLIC_API_OPERATIONS) {
      const responses = entryOf(op).responses as Record<string, unknown>
      const codes = Object.keys(responses)
      expect(codes, op.id).toEqual(expect.arrayContaining(['401', '403', '429']))
      if (op.body || op.query) expect(codes, op.id).toContain('400')
      if (op.path.includes('{')) expect(codes, op.id).toContain('404')
      for (const e of op.errors ?? [])
        expect(codes, `${op.id} ${e.code}`).toContain(String(e.status))
      if (op.deduplicated) expect(codes, op.id).toContain('200')
    }
  })

  it('ejemplos curl y JavaScript con la URL base de producción', () => {
    expect(doc.servers).toEqual([{ url: PUBLIC_API_PRODUCTION_URL, description: 'Producción' }])
    expect(PUBLIC_API_PRODUCTION_URL).toBe('https://arm.example.com/api')
    for (const op of PUBLIC_API_OPERATIONS) {
      const samples = entryOf(op)['x-codeSamples'] as { lang: string; source: string }[]
      expect(
        samples.map((s) => s.lang),
        op.id,
      ).toEqual(['Shell', 'JavaScript'])
      for (const s of samples) {
        expect(s.source, op.id).toContain(`${PUBLIC_API_PRODUCTION_URL}/v1/`)
        expect(s.source, op.id).toContain('Bearer')
      }
      if (op.example) {
        expect(samples[0]?.source, op.id).toContain(JSON.stringify(op.example).slice(0, 20))
      }
    }
    // En otro servidor (desarrollo) se documentan los dos.
    const dev = buildOpenApiDocument({ serverUrl: 'http://localhost:5180/api/', version: 'x' })
    expect(dev.servers.map((s) => s.url)).toEqual([
      'http://localhost:5180/api',
      PUBLIC_API_PRODUCTION_URL,
    ])
  })

  it('los límites documentados son los que aplica la API', () => {
    expect(PUBLIC_API_RATE_LIMITS.ipPerMinute).toBe(API_CONSTANTS.RATE_LIMIT_MAX)
    expect(PUBLIC_API_RATE_LIMITS.tenantPerMinute).toBe(API_CONSTANTS.RATE_LIMIT_TENANT_MAX)
    expect(PUBLIC_API_RATE_LIMITS.windowSeconds).toBe(API_CONSTANTS.RATE_LIMIT_WINDOW_SECONDS)
    expect(apiKeyCreateSchema.parse({ name: 'x' }).rateLimitPerMinute).toBe(
      PUBLIC_API_RATE_LIMITS.keyDefault,
    )
    expect(
      apiKeyCreateSchema.safeParse({
        name: 'x',
        rateLimitPerMinute: PUBLIC_API_RATE_LIMITS.keyMax + 1,
      }).success,
    ).toBe(false)
    for (const n of [
      PUBLIC_API_RATE_LIMITS.keyDefault,
      PUBLIC_API_RATE_LIMITS.keyMax,
      PUBLIC_API_RATE_LIMITS.ipPerMinute,
      PUBLIC_API_RATE_LIMITS.tenantPerMinute,
    ]) {
      expect(doc.info.description).toContain(String(n))
    }
  })
})
