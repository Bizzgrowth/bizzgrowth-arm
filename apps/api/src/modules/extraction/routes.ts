import {
  AMENITY_LABELS,
  ok,
  type PropertyExtraction,
  propertyExtractInputSchema,
  propertyExtractionSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { UpstreamError } from '../../integrations/http'
import { AppError, errors } from '../../lib/errors'
import { validate } from '../../middleware/validate'
import { aiQuota } from '../billing/guard'

/*
 * `POST /v1/properties/extract` — "Extraer datos con IA" del formulario de propiedad
 * (contrato: packages/contracts/src/property-extraction.ts). Montado ANTES de
 * `/v1/properties` en app.ts; vive aparte del módulo de propiedades para no mezclar la IA
 * con el CRUD. Sin estado ni escrituras: el usuario revisa y guarda el formulario.
 */

/** Límite de extracciones por usuario y minuto (cada una es una llamada al modelo). */
export const EXTRACT_PER_MINUTE = 10

const SNAKE: Record<string, keyof PropertyExtraction> = {
  title: 'title',
  description: 'description',
  property_type: 'propertyType',
  operation_type: 'operationType',
  price: 'price',
  rent_price: 'rentPrice',
  admin_fee: 'adminFee',
  city: 'city',
  state: 'state',
  zone: 'zone',
  bedrooms: 'bedrooms',
  bathrooms: 'bathrooms',
  parking_spots: 'parkingSpots',
  total_area: 'totalArea',
  built_area: 'builtArea',
  stratum: 'stratum',
  amenities: 'amenities',
}

/**
 * Número escrito como texto con formato local: '380.000' y '1.234.567,5' (miles con punto),
 * '1,234,567.5' (miles con coma), '92,5' o '2.5' (decimal). Si no es un número, se deja igual.
 */
export function parseLocaleNumber(v: unknown): unknown {
  if (typeof v !== 'string') return v
  const s = v.replace(/[^\d.,]/g, '')
  if (!s) return v
  let n: number
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) n = Number(s.replace(/\./g, '').replace(',', '.'))
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) n = Number(s.replace(/,/g, ''))
  else n = Number(s.replace(',', '.'))
  return Number.isFinite(n) ? n : v
}

/**
 * Respuesta del servicio de IA (snake_case, `null` si no se halló) → campos válidos en
 * camelCase. Cada campo se valida por separado: uno inválido se descarta sin tumbar el resto.
 */
export function normalizeAiExtraction(raw: Record<string, unknown>): PropertyExtraction {
  const out: Record<string, unknown> = {}
  const shape = propertyExtractionSchema.shape
  for (const [snake, camel] of Object.entries(SNAKE)) {
    let value = raw[snake] ?? raw[camel]
    if (value === null || value === undefined || value === '') continue
    if (typeof value === 'string' && camel !== 'title' && camel !== 'description') {
      value = ['city', 'state', 'zone', 'propertyType', 'operationType'].includes(camel)
        ? value.trim()
        : parseLocaleNumber(value)
    }
    if (camel === 'title' && typeof value === 'string') value = value.trim().slice(0, 200)
    if (camel === 'amenities') {
      if (!Array.isArray(value)) continue
      const known = value.filter((a): a is string => typeof a === 'string' && a in AMENITY_LABELS)
      if (known.length === 0) continue
      value = [...new Set(known)]
    }
    if (camel === 'stratum' && typeof value === 'number') value = Math.round(value)
    if (camel === 'rentPrice' && value === 0) continue
    const parsed = shape[camel].safeParse(value)
    if (parsed.success && parsed.data !== undefined) out[camel] = parsed.data
  }
  return out as PropertyExtraction
}

export function extractionRoutes(
  deps: Pick<AppDeps, 'integrations' | 'rateLimiter' | 'env' | 'data'>,
) {
  const r = new Hono<AppEnv>()
  r.post(
    '/',
    deps.rateLimiter.middleware('ai-extract', EXTRACT_PER_MINUTE, (c) => c.var.auth.userId, 60),
    validate('json', propertyExtractInputSchema),
    aiQuota(deps),
    async (c) => {
      const ai = deps.integrations.ai
      if (!ai.configured) throw errors.notConfigured('Servicio de IA (AI_SERVICE_URL)')
      let raw: Record<string, unknown>
      try {
        raw = await ai.extractProperty(c.req.valid('json').text)
      } catch (err) {
        if (err instanceof UpstreamError) {
          const code = JSON.stringify(err.body ?? '')
          if (err.status === 503) {
            throw new AppError(
              503,
              'INTEGRATION_NOT_CONFIGURED',
              'La IA no está configurada en este servidor (falta GOOGLE_API_KEY en el servicio de IA)',
            )
          }
          if (err.status === 422 || code.includes('EXTRACTION_FAILED')) {
            throw errors.badRequest(
              'La IA no pudo interpretar el texto. Prueba con una descripción más clara.',
            )
          }
          if (err.status === 429) {
            throw new AppError(429, 'RATE_LIMITED', 'La IA está saturada. Intenta en unos segundos')
          }
        }
        c.var.log.warn({ err }, 'extracción de propiedad: el servicio de IA falló')
        throw new AppError(
          502,
          'UPSTREAM_ERROR',
          'El servicio de IA no respondió. Intenta de nuevo',
        )
      }
      return c.json(ok(normalizeAiExtraction(raw ?? {})))
    },
  )
  return r
}
