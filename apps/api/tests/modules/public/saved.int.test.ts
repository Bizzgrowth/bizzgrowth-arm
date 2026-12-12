import { randomUUID } from 'node:crypto'
import { type PortalSavedResult, portalSavedResultSchema, SAVED_MAX } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * "Guardados" del portal: `GET /public/portal/saved?ids=…` devuelve SOLO lo que hoy se
 * publicaría en el portal (activas, aprobadas, completas, de inmobiliarias con catálogo), con el
 * mismo mapeo de tarjeta (precio nulo si se oculta) y sin distinguir por qué falta un id.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let C: Awaited<ReturnType<typeof registerTenant>>
let D: Awaited<ReturnType<typeof registerTenant>>
const MARK = `guardados${uniq()}`
const ids: Record<string, string> = {}
const id = (name: string) => ids[name] as string

async function saved(query: string) {
  const res = await t.app.request(`/public/portal/saved?${query}`)
  return {
    status: res.status,
    cache: res.headers.get('cache-control'),
    body: (await res.json()) as { data: PortalSavedResult; error?: { code: string } },
  }
}

const titles = (r: PortalSavedResult) => r.items.map((p) => p.title.replace(`${MARK} `, '')).sort()

async function property(
  tenantId: string,
  name: string,
  opts: { status?: string; moderation?: string; images?: string[] } = {},
) {
  const [row] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price, rent_price,
       admin_fee, city, state, zone, address, bedrooms, bathrooms, built_area, images, status,
       moderation_status)
    values (${tenantId}, ${`${MARK} ${name}`}, 'apartment', 'sale', true, true, 420000000, 2800000,
      350000, 'Medellín', 'Antioquia', 'Laureles', 'Calle privada 9', 3, 2, 90,
      ${`{${(opts.images ?? ['/media/x/1.jpg']).join(',')}}`}, ${opts.status ?? 'active'},
      ${opts.moderation ?? 'approved'})
    returning id`
  if (!row) throw new Error('sin propiedad')
  ids[name] = row.id
}

beforeAll(async () => {
  t = await buildIntApp({})
  A = await registerTenant(t.app, `Guardados A ${uniq()}`)
  B = await registerTenant(t.app, `Guardados B ${uniq()}`)
  C = await registerTenant(t.app, `Guardados C ${uniq()}`)
  D = await registerTenant(t.app, `Guardados D ${uniq()}`)
  // Contacto público: sin él la inmobiliaria no sale en el portal (política de `app_public`).
  const contact = { whatsapp_contact: '+573005550102' }
  await t.admin`
    update public.tenants set public_settings = ${t.admin.json({ ...contact, show_prices: false })}
     where id = ${B.tenantId}`
  await t.admin`
    update public.tenants set public_settings = ${t.admin.json({ ...contact, catalog_enabled: false })}
     where id = ${C.tenantId}`
  await t.admin`
    update public.tenants set public_settings = ${t.admin.json(contact)}, portal_enabled = false
     where id = ${D.tenantId}`
  await t.admin`
    update public.tenants set public_settings = ${t.admin.json(contact)} where id = ${A.tenantId}`
  await property(A.tenantId, 'Activa A')
  await property(A.tenantId, 'Inactiva A', { status: 'inactive' })
  await property(A.tenantId, 'Vendida A', { status: 'sold' })
  await property(A.tenantId, 'Arrendada A', { status: 'rented' })
  await property(A.tenantId, 'Oculta A', { moderation: 'hidden' })
  await property(A.tenantId, 'Sin fotos A', { images: [] })
  await property(B.tenantId, 'Precio oculto B')
  await property(C.tenantId, 'Catalogo oculto C')
  await property(D.tenantId, 'Portal deshabilitado D')
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('guardados del portal', () => {
  it('devuelve solo las publicadas, con la forma de la tarjeta y la caché del listado', async () => {
    const res = await saved(`ids=${Object.values(ids).join(',')}`)
    expect(res.status).toBe(200)
    expect(res.cache).toMatch(/max-age=30\b/)
    const data = portalSavedResultSchema.parse(res.body.data)
    // Fuera: inactiva, vendida, arrendada, pendiente o rechazada por moderación, incompleta y la
    // de inmobiliarias con el catálogo desactivado o fuera del portal.
    expect(titles(data)).toEqual(['Activa A', 'Precio oculto B'])
    const a = data.items.find((p) => p.id === id('Activa A'))
    expect(a?.tenant.slug).toBe(A.tenantSlug)
    expect(a?.price).toBe(420000000)
    expect(a?.rentPrice).toBe(2800000)
    const raw = JSON.stringify(res.body)
    for (const secret of ['Calle privada', A.tenantId, B.tenantId, 'tenantId', 'description']) {
      expect(raw).not.toContain(secret)
    }
  })

  it('precios ocultos por la inmobiliaria → nulos (SEC-11)', async () => {
    const res = await saved(`ids=${id('Precio oculto B')}`)
    const [b] = res.body.data.items
    expect(b?.tenant.showPrices).toBe(false)
    expect(b?.price).toBeNull()
    expect(b?.rentPrice).toBeNull()
    expect(JSON.stringify(res.body)).not.toMatch(/420000000|2800000|350000/)
  })

  it('lo que deja de estar publicado sale en la siguiente consulta', async () => {
    await t.admin`update public.properties set status = 'sold' where id = ${id('Activa A')}`
    expect((await saved(`ids=${id('Activa A')}`)).body.data.items).toEqual([])
    await t.admin`update public.properties set status = 'active' where id = ${id('Activa A')}`
    expect(titles((await saved(`ids=${id('Activa A')}`)).body.data)).toEqual(['Activa A'])
  })

  it('ids de otra cosa (tenants, usuarios, inexistentes) → vacío, sin error ni pista', async () => {
    const other = [A.tenantId, B.tenantId, randomUUID(), randomUUID()].join(',')
    const res = await saved(`ids=${other}`)
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual({ items: [] })
  })

  it('ids repetidos o con espacios cuentan una vez', async () => {
    const res = await saved(`ids=${id('Activa A')},%20${id('Activa A').toUpperCase()}`)
    expect(res.status).toBe(200)
    expect(titles(res.body.data)).toEqual(['Activa A'])
  })

  it('valida: sin ids, ids inválidos o más de 100 → 400', async () => {
    const tooMany = Array.from({ length: SAVED_MAX + 1 }, () => randomUUID()).join(',')
    for (const query of [
      '',
      'ids=',
      'ids=no-es-uuid',
      `ids=${id('Activa A')},123`,
      `ids=${tooMany}`,
    ]) {
      const res = await saved(query)
      expect(res.status, query.slice(0, 40)).toBe(400)
      expect(res.body.error?.code).toBe('VALIDATION_ERROR')
    }
    const max = Array.from({ length: SAVED_MAX }, () => randomUUID()).join(',')
    expect((await saved(`ids=${max}`)).status).toBe(200)
  })
})
