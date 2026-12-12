import {
  PUBLIC_SIMILAR_LIMIT,
  type PublicSimilar,
  publicSimilarSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * "Inmuebles similares" de la ficha pública: solo la misma inmobiliaria, sin el propio
 * ni lo no publicable, orden por parecido, precios ocultos sin oráculo y el mismo 404 de la ficha.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let D: Awaited<ReturnType<typeof registerTenant>>
let E: Awaited<ReturnType<typeof registerTenant>>
let F: Awaited<ReturnType<typeof registerTenant>>
const MARK = `sim${uniq()}`
const ids: Record<string, string> = {}

type Row = {
  tenant: string
  key: string
  type?: string
  op?: 'sale' | 'rent'
  price?: number
  rent?: number | null
  city?: string
  zone?: string | null
  beds?: number | null
  status?: string
  moderation?: string
  images?: string
  createdAt?: string
}

async function insert(rows: Row[]) {
  for (const r of rows) {
    const op = r.op ?? 'sale'
    const [row] = await t.admin<{ id: string }[]>`
      insert into public.properties
        (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price, rent_price,
         city, state, zone, bedrooms, bathrooms, built_area, images, status, moderation_status,
         created_at)
      values
        (${r.tenant}, ${`${MARK} ${r.key}`}, ${r.type ?? 'apartment'}, ${op}, ${op === 'sale'},
         ${op === 'rent'}, ${r.price ?? 0}, ${r.rent ?? null}, ${r.city ?? 'Medellín'}, 'Antioquia',
         ${r.zone === undefined ? 'Laureles' : r.zone}, ${r.beds === undefined ? 3 : r.beds}, 2, 90,
         ${r.images ?? `{/media/${r.key}.jpg}`}, ${r.status ?? 'active'},
         ${r.moderation ?? 'approved'}, ${r.createdAt ?? new Date().toISOString()})
      returning id`
    if (row) ids[r.key] = row.id
  }
}

async function similar(slug: string, id: string) {
  const res = await t.app.request(`/public/catalog/${slug}/properties/${id}/similar`)
  return {
    status: res.status,
    cache: res.headers.get('cache-control'),
    body: (await res.json()) as { data: PublicSimilar; error?: { code: string } },
  }
}

const keys = (data: PublicSimilar) => data.items.map((p) => p.title.replace(`${MARK} `, ''))

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Similares A ${uniq()}`)
  B = await registerTenant(t.app, `Similares B ${uniq()}`)
  D = await registerTenant(t.app, `Similares D ${uniq()}`)
  E = await registerTenant(t.app, `Similares E ${uniq()}`)
  F = await registerTenant(t.app, `Similares F ${uniq()}`)
  await t.admin`
    update public.tenants set public_settings = public_settings || ${t.admin.json({ show_prices: false })}
     where id = ${D.tenantId}`
  const a = A.tenantId
  await insert([
    { tenant: a, key: 'Ref', price: 400_000_000 },
    // Puntajes esperados: operación 32 · tipo 16 · ciudad 8 · zona 4 · precio ±30 % 2 · hab ±1 1.
    { tenant: a, key: 'S1 igual', price: 420_000_000 }, // 63
    { tenant: a, key: 'S2 otra zona', price: 380_000_000, zone: 'Poblado', beds: 2 }, // 59
    { tenant: a, key: 'S3 otra ciudad', price: 400_000_000, city: 'Envigado', zone: null }, // 51
    { tenant: a, key: 'S4 casa cara', type: 'house', price: 900_000_000, beds: 5 }, // 44
    { tenant: a, key: 'S5 arriendo', op: 'rent', rent: 2_500_000 }, // 29
    { tenant: a, key: 'S6 oficina', type: 'office', price: 100_000_000, city: 'Bogotá', beds: 0 }, // 32
    {
      tenant: a,
      key: 'S7 lote',
      type: 'land',
      op: 'rent',
      rent: 900_000,
      city: 'Cali',
      beds: null,
    }, // 0
    // Idénticos a la referencia pero NO publicables: nunca salen.
    { tenant: a, key: 'X inactiva', price: 400_000_000, status: 'inactive' },
    { tenant: a, key: 'X vendida', price: 400_000_000, status: 'sold' },
    { tenant: a, key: 'X arrendada', price: 400_000_000, status: 'rented' },
    { tenant: a, key: 'X sin aprobar', price: 400_000_000, moderation: 'hidden' },
    { tenant: a, key: 'X sin fotos', price: 400_000_000, images: '{}' },
    // Otra inmobiliaria, idéntico: nunca sale en la ficha de A.
    { tenant: B.tenantId, key: 'X de B', price: 400_000_000 },
    // D oculta precios: el más cercano en precio es el MÁS VIEJO; sin oráculo gana el reciente.
    { tenant: D.tenantId, key: 'D ref', price: 400_000_000, createdAt: '2026-01-01T00:00:00Z' },
    { tenant: D.tenantId, key: 'D cerca', price: 410_000_000, createdAt: '2026-02-01T00:00:00Z' },
    { tenant: D.tenantId, key: 'D lejos', price: 9_000_000_000, createdAt: '2026-03-01T00:00:00Z' },
    { tenant: E.tenantId, key: 'E sola', price: 300_000_000 },
    // F: más de 6 en el tramo estricto (venta · apto · Bogotá); ciudad escrita distinto = misma.
    ...(
      [
        ['F ref', 'Chicó', 500, 2],
        ['F1', 'Chicó', 510, 2], // 63
        ['F2', 'Chicó', 900, 2], // 61
        ['F3', 'Chicó', 520, 5], // 62
        ['F4', 'Usaquén', 500, 2, ' bogotá '], // 59
        ['F5', 'Usaquén', 900, 5], // 56 (más cerca en precio que F7)
        ['F6', 'Chicó', 900, 5], // 60
        ['F7', 'Usaquén', 950, 6], // 56
        ['FX otra ciudad', 'Chicó', 500, 2, 'Medellín'], // 51: fuera del tramo
      ] as const
    ).map(([key, zone, millions, beds, city]) => ({
      tenant: F.tenantId,
      key,
      zone,
      beds,
      city: city ?? 'Bogotá',
      price: millions * 1_000_000,
    })),
  ])
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('inmuebles similares', () => {
  it('misma inmobiliaria, sin el propio ni lo no publicable, ordenados por parecido (≤ 6)', async () => {
    const res = await similar(A.tenantSlug, ids.Ref ?? '')
    expect(res.status).toBe(200)
    expect(res.cache).toMatch(/^public, max-age=30\b/)
    const data = publicSimilarSchema.parse(res.body.data)
    expect(data.items.length).toBe(PUBLIC_SIMILAR_LIMIT)
    expect(keys(data)).toEqual([
      'S1 igual',
      'S2 otra zona',
      'S3 otra ciudad',
      'S4 casa cara',
      'S6 oficina',
      'S5 arriendo',
    ])
    expect(new Set(data.items.map((p) => p.tenant.slug))).toEqual(new Set([A.tenantSlug]))
    expect(data.items[0]?.price).toBe(420_000_000)
    const raw = JSON.stringify(res.body)
    for (const hidden of ['X ', A.tenantId, 'tenantId', 'address', 'description']) {
      expect(raw).not.toContain(hidden)
    }
  })

  it('rellena con los más cercanos: desde un lote en Cali los demás salen igual (sin filtro duro)', async () => {
    const res = await similar(A.tenantSlug, ids['S7 lote'] ?? '')
    expect(res.status).toBe(200)
    const got = keys(res.body.data)
    expect(got).toHaveLength(PUBLIC_SIMILAR_LIMIT)
    // Arriendo (32) primero: el apto en arriendo es el único que comparte operación.
    expect(got[0]).toBe('S5 arriendo')
    expect(got).not.toContain('S7 lote')
    expect(got.some((k) => k.startsWith('X '))).toBe(false)
  })

  it('precios ocultos (SEC-11): salen null y el precio no ordena (sin oráculo)', async () => {
    const res = await similar(D.tenantSlug, ids['D ref'] ?? '')
    expect(res.status).toBe(200)
    const data = publicSimilarSchema.parse(res.body.data)
    // Si el precio contara, "D cerca" (±30 %) iría primero; sin él manda lo más reciente.
    expect(keys(data)).toEqual(['D lejos', 'D cerca'])
    for (const p of data.items) {
      expect(p.price).toBeNull()
      expect(p.rentPrice).toBeNull()
      expect(p.adminFee).toBeNull()
      expect(p.tenant.showPrices).toBe(false)
    }
  })

  it('tramo estricto con más de 6: orden por puntaje y desempate por precio más cercano', async () => {
    const res = await similar(F.tenantSlug, ids['F ref'] ?? '')
    expect(res.status).toBe(200)
    expect(keys(res.body.data)).toEqual(['F1', 'F3', 'F2', 'F6', 'F4', 'F5'])
  })

  it('sin otros publicables → lista vacía', async () => {
    const res = await similar(E.tenantSlug, ids['E sola'] ?? '')
    expect(res.status).toBe(200)
    expect(res.body.data.items).toEqual([])
  })

  it('inexistente, no publicable, ajeno o catálogo oculto → el MISMO 404 que la ficha', async () => {
    const ficha = await t.app.request(
      `/public/catalog/${A.tenantSlug}/properties/00000000-0000-4000-8000-000000000000`,
    )
    expect(ficha.status).toBe(404)
    const reference = await ficha.json()
    const cases: [string, string][] = [
      [A.tenantSlug, '00000000-0000-4000-8000-000000000000'],
      [A.tenantSlug, ids['X inactiva'] ?? ''],
      [A.tenantSlug, ids['X vendida'] ?? ''],
      [A.tenantSlug, ids['X sin aprobar'] ?? ''],
      [A.tenantSlug, ids['X de B'] ?? ''],
      [`no-existe-${uniq()}`, ids.Ref ?? ''],
    ]
    for (const [slug, id] of cases) {
      const res = await similar(slug, id)
      expect(res.status, `${slug}/${id}`).toBe(404)
      expect(res.body).toEqual(reference)
    }
    expect((await similar(A.tenantSlug, 'no-es-uuid')).status).toBe(400)
    await t.admin`
      update public.tenants set public_settings = public_settings || ${t.admin.json({ catalog_enabled: false })}
       where id = ${B.tenantId}`
    const hidden = await similar(B.tenantSlug, ids['X de B'] ?? '')
    expect(hidden.status).toBe(404)
    expect(hidden.body).toEqual(reference)
  })
})
