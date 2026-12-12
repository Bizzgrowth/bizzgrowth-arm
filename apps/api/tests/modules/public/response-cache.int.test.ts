import type { PropertyDetail } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * la micro-caché pública se vacía AL INSTANTE cuando una propiedad cambia por el
 * panel (NOTIFY `public_catalog` al confirmar). Antes una vendida seguía en el portal hasta 60 s
 * para un visitante nuevo. Caché ENCENDIDA a propósito (las demás pruebas la apagan).
 */

const MARK = `cache${uniq()}`
let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>

async function property(key: string) {
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, price, city, state, zone,
       bedrooms, images, status)
    values (${A.tenantId}, ${`${MARK} ${key}`}, 'apartment', 'sale', true, 400000000, 'Chía',
            'Cundinamarca', 'Centro', 3, ${`{/media/${MARK}-${key}.jpg}`}, 'active')
    returning id`
  return p?.id ?? ''
}

async function publicDetail(id: string) {
  const res = await t.app.request(`/public/catalog/${A.tenantSlug}/properties/${id}`)
  const body = (await res.json()) as { data?: { title: string } }
  return { status: res.status, title: body.data?.title }
}

/** El NOTIFY llega por la conexión LISTEN en segundo plano: se espera un poco, sin dormir fijo. */
async function eventually(check: () => Promise<boolean>, ms = 3_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return false
}

beforeAll(async () => {
  t = await buildIntApp({}, { constants: { PUBLIC_RESPONSE_CACHE_SECONDS: 60 } })
  A = await registerTenant(t.app, `Caché pública ${uniq()}`)
}, 60_000)

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('micro-caché pública  invalidada por cambios de propiedades ', () => {
  it('un cambio por SQL sin evento sigue en caché; marcarla vendida por el panel la saca al instante', async () => {
    const id = await property('Vendida')
    expect(await publicDetail(id)).toEqual({ status: 200, title: `${MARK} Vendida` })

    // Control: la caché está encendida (un cambio sin evento no se ve todavía).
    await t.admin`update public.properties set title = ${`${MARK} Otro`} where id = ${id}`
    expect((await publicDetail(id)).title).toBe(`${MARK} Vendida`)

    const sold = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, { status: 'sold' })
    expect(sold.status).toBe(200)
    expect(await eventually(async () => (await publicDetail(id)).status === 404)).toBe(true)
  })

  it('editar por el panel también refresca lo que ve un visitante nuevo', async () => {
    const id = await property('Editada')
    expect((await publicDetail(id)).title).toBe(`${MARK} Editada`)
    const res = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, {
      title: `${MARK} Editada nueva`,
    })
    expect(res.status).toBe(200)
    expect(
      await eventually(async () => (await publicDetail(id)).title === `${MARK} Editada nueva`),
    ).toBe(true)
  })
})
