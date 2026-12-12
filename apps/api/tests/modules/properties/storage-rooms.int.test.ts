import {
  type Paginated,
  type PortalPropertyPage,
  type PropertyDetail,
  type PropertyListItem,
  type PublicProperty,
  paginatedSchema,
  portalPropertyPageSchema,
  propertyDetailSchema,
  propertyListItemSchema,
  publicPropertySchema,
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
 * cantidad de depósitos (cuarto útil, `storageRooms`) en el panel (crear, editar, leer,
 * listar) y en el portal público con DOS inmobiliarias (listado y ficha), aislada por tenant.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
const MARK = `deposito${uniq()}`

const base = {
  propertyType: 'apartment',
  operationType: 'sale',
  price: 350_000_000,
  city: 'Neiva',
  state: 'Huila',
  zone: 'Mirador del Parque',
  bedrooms: 3,
  bathrooms: 2,
  parkingSpots: 1,
}

async function getJson<T>(path: string) {
  const res = await t.app.request(path)
  return { status: res.status, body: (await res.json()) as { data: T } }
}

/** Publicable en el portal: una foto externa (el portal exige al menos una). */
async function publish(id: string) {
  await t.admin`update public.properties set images = '{/media/prop/1.jpg}' where id = ${id}`
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Depósitos A ${uniq()}`)
  B = await registerTenant(t.app, `Depósitos B ${uniq()}`)
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('panel: storageRooms', () => {
  let id: string

  it('crear con 1 depósito; sin el dato queda en 0', async () => {
    const res = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: `${MARK} Apartamento 302`,
      storageRooms: 1,
    })
    expect(res.status).toBe(201)
    const p = propertyDetailSchema.parse(res.body.data)
    expect(p.storageRooms).toBe(1)
    expect(p.parkingSpots).toBe(1)
    id = p.id
    const none = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: `${MARK} Apartamento 505`,
    })
    expect(none.status).toBe(201)
    expect(propertyDetailSchema.parse(none.body.data).storageRooms).toBe(0)
  })

  it('validación: entero de 0 a 100', async () => {
    for (const storageRooms of [-1, 101, 1.5, 'uno']) {
      const res = await A.client.post('/v1/properties', {
        ...base,
        title: `${MARK} inválida`,
        storageRooms,
      })
      expect(res.status, String(storageRooms)).toBe(400)
    }
    expect((await A.client.patch(`/v1/properties/${id}`, { storageRooms: -1 })).status).toBe(400)
  })

  it('editar (parche) solo cambia los depósitos; detalle y listado los devuelven', async () => {
    const upd = await A.client.patch<PropertyDetail>(`/v1/properties/${id}`, { storageRooms: 2 })
    expect(upd.status).toBe(200)
    const after = propertyDetailSchema.parse(upd.body.data)
    expect(after.storageRooms).toBe(2)
    expect(after.parkingSpots).toBe(1)
    const detail = await A.client.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(propertyDetailSchema.parse(detail.body.data).storageRooms).toBe(2)
    const list = await A.client.get<Paginated<PropertyListItem>>(
      `/v1/properties?search=${MARK}&pageSize=50`,
    )
    const page = paginatedSchema(propertyListItemSchema).parse(list.body.data)
    expect(page.items.find((p) => p.id === id)?.storageRooms).toBe(2)
  })

  it('otra inmobiliaria no lo lee ni lo edita (mismo 404)', async () => {
    expect((await B.client.get(`/v1/properties/${id}`)).status).toBe(404)
    expect((await B.client.patch(`/v1/properties/${id}`, { storageRooms: 9 })).status).toBe(404)
    const [row] = await t.admin<{ storage_rooms: number }[]>`
      select storage_rooms from public.properties where id = ${id}`
    expect(row?.storage_rooms).toBe(2)
  })
})

describe('portal público: storageRooms con dos inmobiliarias', () => {
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    const a = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: `${MARK} Portal A`,
      storageRooms: 1,
    })
    const b = await B.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: `${MARK} Portal B`,
      city: 'Cali',
      state: 'Valle',
    })
    ids.A = a.body.data.id
    ids.B = b.body.data.id
    await publish(ids.A)
    await publish(ids.B)
  })

  it('el listado del portal trae los depósitos de cada inmobiliaria', async () => {
    const res = await getJson<PortalPropertyPage>(
      `/public/portal/properties?search=${MARK}%20Portal`,
    )
    expect(res.status).toBe(200)
    const page = portalPropertyPageSchema.parse(res.body.data)
    const byTitle = Object.fromEntries(page.items.map((p) => [p.title, p]))
    expect(byTitle[`${MARK} Portal A`]?.storageRooms).toBe(1)
    expect(byTitle[`${MARK} Portal A`]?.tenant.slug).toBe(A.tenantSlug)
    expect(byTitle[`${MARK} Portal B`]?.storageRooms).toBe(0)
    expect(byTitle[`${MARK} Portal B`]?.tenant.slug).toBe(B.tenantSlug)
  })

  it('la ficha pública lo trae; por la inmobiliaria ajena es el mismo 404', async () => {
    const res = await getJson<PublicProperty>(`/public/catalog/${A.tenantSlug}/properties/${ids.A}`)
    expect(res.status).toBe(200)
    expect(publicPropertySchema.parse(res.body.data).storageRooms).toBe(1)
    const cross = await getJson(`/public/catalog/${B.tenantSlug}/properties/${ids.A}`)
    expect(cross.status).toBe(404)
  })
})
