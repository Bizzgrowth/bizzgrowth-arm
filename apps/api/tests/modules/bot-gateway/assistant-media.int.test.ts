import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp, type TestApp } from '../../../src/integrations/testing'
import { cleanupTestData, registerTenant } from '../../support/int-app'

/*
 * La pasarela solo le muestra a la IA las fotos/videos que eligió quien publica (en su
 * orden) o, sin selección, la portada: `search-properties` y `get-property` (ver_propiedad) nunca
 * exponen el resto de la galería, así la IA ni siquiera puede pedir una foto no elegida.
 */

const SERVICE_KEY = 's'.repeat(40)
let t: TestApp
let A: string
let chosen: string
let plain: string

interface Body {
  data: {
    property: Record<string, unknown>
    properties: Record<string, unknown>[]
  }
}

async function call(path: string, body: unknown) {
  const res = await t.app.request(`/internal/bot/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_KEY}`,
      'X-Tenant-Id': A,
    },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as Body }
}

const img = (n: number) => `/media/t121gw/${n}.jpg`
const VIDEO = '/media/t121gw/recorrido.mp4'

beforeAll(async () => {
  t = await buildTestApp()
  A = (await registerTenant(t.app)).tenantId
  const [c] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images, videos, assistant_media, property_code)
    values (${A}, 'Apto elegido', 'apartment', 'sale', 400000000, 'Chía', 'Cundinamarca',
      ${[img(1), img(2), img(3), img(4)]}, ${[VIDEO]}, ${[img(3), VIDEO, img(1)]}, 'T121-1') returning id`
  chosen = c?.id ?? ''
  const [p] = await t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images, videos, property_code)
    values (${A}, 'Apto sin elegir', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca',
      ${[img(7), img(8)]}, ${[VIDEO]}, 'T121-2') returning id`
  plain = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

const tail = (urls: unknown) => (urls as string[]).map((u) => u.replace(/^.*\/media\//, '/media/'))

describe('pasarela: solo lo elegido', () => {
  it('get-property: fotos y videos elegidos, en su orden, con el total enviable', async () => {
    const r = await call('get-property', { tenant_id: A, property_id: chosen })
    expect(r.status).toBe(200)
    const p = r.body.data.property
    expect(tail(p.images)).toEqual([img(3), img(1)])
    expect(tail(p.videos)).toEqual([VIDEO])
    expect(p).toMatchObject({ media_selected: true, media_total: 3, photos_count: 2 })
    expect(JSON.stringify(p)).not.toContain(img(2))
  })

  it('sin selección: solo la portada y ningún video', async () => {
    const p = (await call('get-property', { tenant_id: A, property_id: plain })).body.data.property
    expect(tail(p.images)).toEqual([img(7)])
    expect(p.videos).toEqual([])
    expect(p).toMatchObject({ media_selected: false, media_total: 1 })
  })

  it('search-properties: lo mismo en cada inmueble del listado', async () => {
    const r = await call('search-properties', { tenant_id: A, filters: { city: 'Chía' } })
    expect(r.status).toBe(200)
    const byId = new Map(r.body.data.properties.map((p) => [p.id, p]))
    expect(tail(byId.get(chosen)?.images)).toEqual([img(3), img(1)])
    expect(tail(byId.get(plain)?.images)).toEqual([img(7)])
    expect(byId.get(plain)?.videos).toEqual([])
  })
})
