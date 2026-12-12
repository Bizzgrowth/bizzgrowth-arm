import { type PropertyExtraction, propertyExtractionSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { normalizeAiExtraction, parseLocaleNumber } from '../../../src/modules/extraction/routes'
import { startHttpMock } from '../../support/http-mock'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

/*
 * `POST /v1/properties/extract` contra un servicio de IA simulado (servidor HTTP local con
 * las respuestas reales de `apps/ai` A.5): éxito, normalización, IA sin clave (503),
 * texto no interpretable (422 → 400), caída (502), permisos y validación.
 */

let t: IntApp
let ai: Awaited<ReturnType<typeof startHttpMock>>
let A: Awaited<ReturnType<typeof registerTenant>>

const TEXT =
  'Vendo apartamento en Laureles, Medellín. 3 habitaciones, 2 baños, 1 parqueadero, 92 m², estrato 5. Precio $560.000.000, administración $380.000.'

beforeAll(async () => {
  ai = await startHttpMock()
  t = await buildIntApp({ AI_SERVICE_URL: ai.url })
  A = await registerTenant(t.app, `Extracción ${uniq()}`)
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
  await ai.close()
})

describe('POST /v1/properties/extract', () => {
  it('reenvía el texto a /extract-property y devuelve campos válidos en camelCase', async () => {
    ai.on('POST /extract-property', () => ({
      json: {
        success: true,
        data: {
          title: 'Apartamento en Laureles',
          description: null,
          property_type: 'apartment',
          operation_type: 'sale',
          price: 560000000,
          rent_price: null,
          admin_fee: '380.000',
          city: 'Medellín',
          state: null,
          zone: 'Laureles',
          bedrooms: 3,
          bathrooms: 2,
          parking_spots: 1,
          total_area: 92,
          built_area: null,
          stratum: 5,
          amenities: ['parking', 'inventada', 'elevator'],
        },
      },
    }))
    const res = await A.client.post<PropertyExtraction>('/v1/properties/extract', { text: TEXT })
    expect(res.status).toBe(200)
    const data = propertyExtractionSchema.strict().parse(res.body.data)
    expect(data).toEqual({
      title: 'Apartamento en Laureles',
      propertyType: 'apartment',
      operationType: 'sale',
      price: 560000000,
      adminFee: 380000,
      city: 'Medellín',
      zone: 'Laureles',
      bedrooms: 3,
      bathrooms: 2,
      parkingSpots: 1,
      totalArea: 92,
      stratum: 5,
      amenities: ['parking', 'elevator'],
    })
    const call = ai.calls.at(-1)
    expect(call?.body).toEqual({ text: TEXT })
    expect(call?.headers['x-internal-token']).toBeTruthy()
  })

  it('IA sin clave (503 AI_NOT_CONFIGURED) → 503 INTEGRATION_NOT_CONFIGURED', async () => {
    ai.on('POST /extract-property', () => ({
      status: 503,
      json: {
        success: false,
        error: { code: 'AI_NOT_CONFIGURED', message: 'Falta GOOGLE_API_KEY' },
      },
    }))
    const res = await A.client.post('/v1/properties/extract', { text: TEXT })
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('INTEGRATION_NOT_CONFIGURED')
  })

  it('texto no interpretable (422 EXTRACTION_FAILED) → 400 con mensaje claro', async () => {
    ai.on('POST /extract-property', () => ({
      status: 422,
      json: { success: false, error: { code: 'EXTRACTION_FAILED', message: 'sin JSON' } },
    }))
    const res = await A.client.post('/v1/properties/extract', { text: TEXT })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toMatch(/no pudo interpretar/)
  })

  it('servicio caído → 502 UPSTREAM_ERROR', async () => {
    ai.on('POST /extract-property', () => ({ status: 500, text: 'boom' }))
    const res = await A.client.post('/v1/properties/extract', { text: TEXT })
    expect(res.status).toBe(502)
    expect(res.body.error.code).toBe('UPSTREAM_ERROR')
  })

  it('validación (texto corto) 400; read_only 403; sin sesión 401', async () => {
    expect((await A.client.post('/v1/properties/extract', { text: 'corto' })).status).toBe(400)
    const reader = await addMember(t, A.client, 'read_only')
    expect((await reader.client.post('/v1/properties/extract', { text: TEXT })).status).toBe(403)
    const anon = await t.app.request('/v1/properties/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: TEXT }),
    })
    expect(anon.status).toBe(401)
  })
})

describe('normalizeAiExtraction', () => {
  it('descarta valores inválidos sin tumbar el resto', () => {
    expect(
      normalizeAiExtraction({
        property_type: 'castillo',
        operation_type: 'rent',
        rent_price: 0,
        bedrooms: -1,
        stratum: 9,
        bathrooms: '2',
        city: '  Bogotá ',
        amenities: 'pool',
      }),
    ).toEqual({ operationType: 'rent', bathrooms: 2, city: 'Bogotá' })
  })
})

describe('parseLocaleNumber', () => {
  it('entiende separadores de miles y decimales comunes', () => {
    expect(parseLocaleNumber('380.000')).toBe(380000)
    expect(parseLocaleNumber('$ 1.234.567,5')).toBe(1234567.5)
    expect(parseLocaleNumber('1,234,567.5')).toBe(1234567.5)
    expect(parseLocaleNumber('92,5 m²')).toBe(92.5)
    expect(parseLocaleNumber('2.5')).toBe(2.5)
    expect(parseLocaleNumber('sin dato')).toBe('sin dato')
  })
})
