import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { searchTerms } from '../../../src/modules/bot-gateway/routes/property-lookup'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * (P2 de docs/proceso/QA-EMPLEADO-IA.md) — el cliente dice «el 305», «el 101» o «Reserva del
 * Molino»: `get-property` lo encuentra por el número (palabra completa del título o de la
 * referencia) y `search-properties` acepta `text`. Solo propiedades ACTIVAS de la inmobiliaria
 * (regla del portal); la vendida responde «no disponible» como con la referencia exacta; lo de
 * otra inmobiliaria no existe (mismo 404).
 */

const SERVICE_KEY = 's'.repeat(40)
let t: TestApp
let A: string
let B: string
const ids: Record<string, string> = {}

interface Body {
  data: Record<string, unknown> & {
    property: Record<string, unknown> | null
    matches?: { id: string; title: string; price: number | null }[]
    properties?: { id: string; title: string; amenities?: string[] }[]
  }
  error: { code: string; message: string }
}

async function call(path: string, body: Record<string, unknown>, tenant = A) {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': tenant,
    },
    body: JSON.stringify({ tenant_id: tenant, ...body }),
  })
  return { status: res.status, body: (await res.json()) as Body }
}

const byCode = (code: string, tenant = A) => call('get-property', { property_code: code }, tenant)
const search = (filters: Record<string, unknown>) =>
  call('search-properties', { filters, limit: 10 })

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  B = (await registerTenant(t.app)).tenantId
  const rows: [string, string, string, string, string, number, string[]][] = [
    // clave, tenant, código, título, estado, precio, amenidades
    ['a305', A, 'HZ-305', 'Apartamento 305 Reserva del Molino', 'active', 342, ['balcón']],
    ['a406', A, 'HZ-406', 'Apartamento 406 Reserva del Molino', 'active', 425, ['gimnasio']],
    ['a101', A, 'HZ-101', 'Apartamento 101 Torre Arrayanes', 'active', 315, []],
    ['a501', A, 'HZ-501', 'Penthouse 501 Mirador de Chía', 'active', 458, ['terraza']],
    ['a208', A, 'HZ-208', 'Apartamento 208 Portal de Granjitas', 'sold', 330, []],
    ['a3050', A, 'HZ-3050', 'Bodega 3050 Zona Franca', 'active', 900, []],
    ['b777', B, 'OTR-777', 'Apartamento 777 Ajeno', 'active', 500, []],
  ]
  for (const [key, tenant, code, title, status, millions, amenities] of rows) {
    const [p] = await t.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, property_code, title, property_type, operation_type,
        price, city, state, zone, status, images, amenities, bedrooms)
      values (${tenant}, ${code}, ${title}, 'apartment', 'sale', ${millions * 1_000_000}, 'Chía',
        'Cundinamarca', 'Centro', ${status}, ${['/media/x/1.jpg']}, ${amenities}, 2)
      returning id`
    ids[key] = p?.id ?? ''
  }
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('searchTerms (texto del cliente → palabras buscables)', () => {
  it('quita tildes, mayúsculas, relleno y todo lo que no sea a-z/0-9', () => {
    expect(searchTerms('el apto 305')).toEqual(['305'])
    expect(searchTerms('Apartamento N° 101')).toEqual(['101'])
    expect(searchTerms('Mirador de CHÍA')).toEqual(['mirador', 'chia'])
    expect(searchTerms("305'; drop table properties; --")).toEqual([
      '305',
      'drop',
      'table',
      'properties',
    ])
    expect(searchTerms('%_\\')).toEqual([])
    expect(searchTerms('a b c d e f g h i j 1 2 3 4 5 6 7 8')).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ])
  })
})

describe('get-property por número o nombre (ver_propiedad)', () => {
  it('la referencia exacta sigue funcionando', async () => {
    const r = await byCode('HZ-305')
    expect(r.status).toBe(200)
    expect(r.body.data.property?.id).toBe(ids.a305)
  })

  it('«305», «el 305», «apto 101» y «hz 406» encuentran SU ficha (palabra completa)', async () => {
    for (const [code, key] of [
      ['305', 'a305'],
      ['el 305', 'a305'],
      ['apto 101', 'a101'],
      ['hz 406', 'a406'],
      ['penthouse', 'a501'],
      ['3050', 'a3050'],
    ] as const) {
      const r = await byCode(code)
      expect(r.status, code).toBe(200)
      expect(r.body.data.property?.id, code).toBe(ids[key])
    }
  })

  it('varias activas con ese nombre → la lista para elegir (solo activas, con precio)', async () => {
    const r = await byCode('Reserva del Molino')
    expect(r.status).toBe(200)
    expect(r.body.data.property).toBeNull()
    expect(r.body.data.matches?.map((m) => m.id).sort()).toEqual([ids.a305, ids.a406].sort())
    expect(r.body.data.matches?.find((m) => m.id === ids.a305)?.price).toBe(342_000_000)
    expect(r.body.data.total).toBe(2)
  })

  it('la vendida por su número → 409 no disponible; inexistente y ajena → mismo 404', async () => {
    const sold = await byCode('208')
    expect(sold.status).toBe(409)
    expect(sold.body.error.code).toBe('PROPERTY_NOT_AVAILABLE')
    const none = await byCode('999')
    const foreign = await byCode('777')
    expect(none.status).toBe(404)
    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(none.body)
    expect((await byCode('30')).status).toBe(404) // «30» no es «305» ni «3050»
  })

  it('con precios ocultos, la lista para elegir tampoco los trae', async () => {
    await t.admin`update public.tenants set public_settings = public_settings || '{"show_prices": false}'::jsonb where id = ${A}`
    try {
      const r = await byCode('Molino')
      expect(r.body.data.matches?.every((m) => m.price === null)).toBe(true)
    } finally {
      await t.admin`update public.tenants set public_settings = public_settings - 'show_prices' where id = ${A}`
    }
  })
})

describe('search-properties con texto (buscar_propiedades)', () => {
  it('por número (palabra completa), por conjunto y sin tildes; solo activas', async () => {
    const titles = async (text: string) =>
      ((await search({ text })).body.data.properties ?? []).map((p) => p.title).sort()
    expect(await titles('305')).toEqual(['Apartamento 305 Reserva del Molino'])
    expect(await titles('reserva del molino')).toEqual([
      'Apartamento 305 Reserva del Molino',
      'Apartamento 406 Reserva del Molino',
    ])
    expect(await titles('mirador chia')).toEqual(['Penthouse 501 Mirador de Chía'])
    expect(await titles('208')).toEqual([]) // vendida: nunca en la búsqueda
    expect(await titles('777')).toEqual([]) // de otra inmobiliaria
  })

  it('el texto se combina con los demás filtros, va al enlace del portal y trae amenidades', async () => {
    const r = await search({ text: 'Molino', price_max: 400_000_000 })
    expect(r.body.data.properties?.map((p) => p.id)).toEqual([ids.a305])
    expect(r.body.data.total).toBe(1)
    expect(r.body.data.properties?.[0]?.amenities).toEqual(['balcón'])
    expect(String(r.body.data.catalog_url)).toContain('q=molino')
  })

  it('valida la entrada (largo) y el texto sin palabras buscables no filtra', async () => {
    expect((await search({ text: 'x'.repeat(121) })).status).toBe(400)
    const all = await search({ text: '%%' })
    expect(all.status).toBe(200)
    expect(all.body.data.total).toBe(5)
  })
})
