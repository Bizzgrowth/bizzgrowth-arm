import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  type Paginated,
  type PropertyDetail,
  type PropertyListItem,
  type PropertyStats,
  paginatedSchema,
  propertyDetailSchema,
  propertyListItemSchema,
  propertyStatsSchema,
  type UserInviteResult,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  TEST_DOMAIN,
  tokenFromOutbox,
  uniq,
} from '../../support/int-app'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client

const base = {
  title: 'Apartamento de prueba en Laureles',
  propertyType: 'apartment',
  operationType: 'sale',
  price: 420_000_000,
  city: 'Medellín',
  state: 'Antioquia',
  zone: 'Laureles',
  bedrooms: 3,
  bathrooms: 2.5,
}

// PNG mínimo válido (1x1).
const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

async function upload(c: Client, bytes: Uint8Array, type: string, name = 'foto.png') {
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  form.set('kind', 'image')
  return c.call<{ url: string; key: string }>('POST', '/v1/properties/media', { form })
}

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Tenant A ${uniq()}`)
  B = await registerTenant(t.app, `Tenant B ${uniq()}`)
  // Agente de A (invitado → define contraseña → login).
  const email = `agente-a-${uniq()}@${TEST_DOMAIN}`
  await A.client.post<UserInviteResult>('/v1/users/invite', {
    email,
    fullName: 'Agente A',
    role: 'agent',
  })
  await new Client(t.app).post('/auth/reset-password', {
    token: tokenFromOutbox(t.outbox, email),
    newPassword: 'Rio-Cauca-Amanecer-77',
  })
  agentA = new Client(t.app)
  await agentA.signIn(email, 'Rio-Cauca-Amanecer-77')
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('listado del seed (usuario real del seed)', () => {
  it('admin de Andina ve sus 15 propiedades, paginadas y ordenadas', async () => {
    const c = new Client(t.app)
    await c.signIn('admin@andina-propiedades.test', 'Admin123!Dev')
    const page1 = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?pageSize=10&sort=propertyCode&order=asc',
    )
    expect(page1.status).toBe(200)
    const parsed = paginatedSchema(propertyListItemSchema).parse(page1.body.data)
    expect(parsed.total).toBe(15)
    expect(parsed.totalPages).toBe(2)
    expect(parsed.items).toHaveLength(10)
    expect(parsed.items[0]?.propertyCode).toBe('PROP-00001')
    expect(parsed.items.every((p) => p.tenantId === parsed.items[0]?.tenantId)).toBe(true)
    const page2 = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?pageSize=10&page=2&sort=propertyCode&order=asc',
    )
    expect(page2.body.data.items).toHaveLength(5)
    expect(page2.body.data.items[0]?.propertyCode).toBe('PROP-00011')
  })

  it('filtros: estado, tipo, operación, precio, búsqueda sin tildes', async () => {
    const c = new Client(t.app)
    await c.signIn('agente@andina-propiedades.test', 'Agente123!Dev')
    const all = (await c.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=100')).body.data
      .items
    const active = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?status=active&pageSize=100',
    )
    expect(active.body.data.total).toBe(all.filter((p) => p.status === 'active').length)
    const rent = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?operationType=rent&pageSize=100',
    )
    expect(rent.body.data.items.every((p) => p.isForRent || p.operationType === 'rent')).toBe(true)
    const cheap = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?priceMax=5000000&pageSize=100',
    )
    expect(cheap.body.data.items.every((p) => p.price <= 5_000_000)).toBe(true)
    const byCity = await c.get<Paginated<PropertyListItem>>(
      '/v1/properties?city=medellin&pageSize=100',
    )
    expect(byCity.body.data.total).toBe(all.filter((p) => p.city === 'Medellín').length)
    expect(byCity.body.data.total).toBeGreaterThan(0)
    const sorted = (
      await c.get<Paginated<PropertyListItem>>('/v1/properties?sort=price&order=desc&pageSize=100')
    ).body.data.items
    expect(sorted.map((p) => p.price)).toEqual(
      [...sorted.map((p) => p.price)].sort((x, y) => y - x),
    )
    expect((await c.get('/v1/properties?pageSize=1000')).status).toBe(400)
    expect((await c.get('/v1/properties?status=desconocido')).body.error.code).toBe(
      'VALIDATION_ERROR',
    )
  })
})

describe('CRUD', () => {
  let id: string

  it('el agente crea (201, código PROP, flags derivados, auditoría)', async () => {
    const res = await agentA.post<PropertyDetail>('/v1/properties', base)
    expect(res.status).toBe(201)
    const p = propertyDetailSchema.parse(res.body.data)
    expect(p).toMatchObject({
      propertyCode: 'PROP-00001',
      isForSale: true,
      isForRent: false,
      currency: 'COP',
      country: 'Colombia',
      bathrooms: 2.5,
      tenantId: A.tenantId,
    })
    id = p.id
    const [audit] =
      await t.admin`select action, actor_user_id from public.audit_log where entity_id = ${id}`
    expect(audit?.action).toBe('property.created')
  })

  it('validación: 400 con detalles', async () => {
    const res = await agentA.post('/v1/properties', { ...base, title: 'Casa', stratum: 9 })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
    const paths = (res.body.error.details as { path: string[] }[]).map((d) => d.path.join('.'))
    expect(paths).toEqual(expect.arrayContaining(['title', 'stratum']))
  })

  it('no acepta un propietario de otro tenant', async () => {
    const [foreignOwner] = await t.admin`select id from public.owners limit 1`
    const res = await agentA.post('/v1/properties', { ...base, ownerId: foreignOwner?.id })
    expect(res.status).toBe(400)
  })

  it('detalle, actualización parcial y stats', async () => {
    const got = await agentA.get<PropertyDetail>(`/v1/properties/${id}`)
    expect(got.body.data.title).toBe(base.title)
    const upd = await agentA.patch<PropertyDetail>(`/v1/properties/${id}`, {
      price: 400_000_000,
      isForRent: true,
      rentPrice: 3_500_000,
    })
    expect(upd.status).toBe(200)
    expect(upd.body.data).toMatchObject({
      price: 400_000_000,
      isForRent: true,
      isForSale: true,
      rentPrice: 3_500_000,
    })
    const stats = await agentA.get<PropertyStats>(`/v1/properties/${id}/stats`)
    expect(propertyStatsSchema.parse(stats.body.data)).toMatchObject({
      viewCount: 0,
      distinctLeads: 0,
      appointments: { total: 0 },
    })
    const v1 = await agentA.post<{ viewCount: number }>(`/v1/properties/${id}/views`)
    const v2 = await agentA.post<{ viewCount: number }>(`/v1/properties/${id}/views`)
    expect([v1.body.data.viewCount, v2.body.data.viewCount]).toEqual([1, 2])
  })

  it('duplicar: "Copia de", inactiva, no destacada, código nuevo', async () => {
    await agentA.patch(`/v1/properties/${id}`, { isFeatured: true })
    const dup = await agentA.post<PropertyDetail>(`/v1/properties/${id}/duplicate`)
    expect(dup.status).toBe(201)
    expect(dup.body.data).toMatchObject({
      title: `Copia de ${base.title}`,
      status: 'inactive',
      isFeatured: false,
      propertyCode: 'PROP-00002',
      viewCount: 0,
    })
  })

  it('agente no borra (solo admin)', async () => {
    expect((await agentA.del(`/v1/properties/${id}`)).status).toBe(403)
  })
})

describe('aislamiento entre tenants (API)', () => {
  it('B no lee, no edita, no duplica ni borra una propiedad de A → 404', async () => {
    const created = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: 'Propiedad privada de A',
    })
    const id = created.body.data.id
    expect((await B.client.get(`/v1/properties/${id}`)).status).toBe(404)
    expect((await B.client.get(`/v1/properties/${id}/stats`)).status).toBe(404)
    expect((await B.client.patch(`/v1/properties/${id}`, { title: 'Hackeada por B' })).status).toBe(
      404,
    )
    expect((await B.client.post(`/v1/properties/${id}/duplicate`)).status).toBe(404)
    expect((await B.client.post(`/v1/properties/${id}/views`)).status).toBe(404)
    expect((await B.client.del(`/v1/properties/${id}`)).status).toBe(404)
    const list = await B.client.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=100')
    expect(list.body.data.items.some((p) => p.id === id)).toBe(false)
    const [row] = await t.admin`select title from public.properties where id = ${id}`
    expect(row?.title).toBe('Propiedad privada de A')
  })

  it('read_only del seed: lee pero no escribe', async () => {
    const c = new Client(t.app)
    await c.signIn('consulta@caribe-hogar.test', 'Lectura123!Dev')
    expect((await c.get('/v1/properties')).status).toBe(200)
    const res = await c.post('/v1/properties', base)
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('FORBIDDEN')
  })
})

describe('archivos', () => {
  it('sube imagen (firma real), la registra en procesamiento y borra sus archivos con la última propiedad', async () => {
    const up = await upload(A.client, PNG, 'image/png')
    expect(up.status).toBe(201)
    expect(up.body.data.url).toMatch(
      new RegExp(`^/media/${A.tenantId}/properties/[0-9a-f-]{36}/image\\.webp$`),
    )
    // El original queda guardado hasta que el servicio de media genere la versión WebP.
    const dir = path.dirname(path.join(t.storageRoot, up.body.data.key))
    const source = path.join(dir, 'source.png')
    expect(existsSync(source)).toBe(true)

    // El ORIGINAL (puede traer EXIF/GPS) nunca se sirve por /media, ni con sesión: 404
    // genérico aunque su ruta se deduzca de la URL pública.
    const served = await A.client.get(`/media/${path.relative(t.storageRoot, source)}`)
    expect(served.status).toBe(404)
    expect(served.body.error).toEqual({ code: 'NOT_FOUND', message: 'Recurso no encontrado' })

    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      images: [up.body.data.url, '/media/seed/casa-exterior-01.webp'],
    })
    expect(p.body.data.media.map((m) => m.status)).toEqual(['processing'])
    // La copia comparte la imagen: borrar la original NO debe borrar el archivo.
    const copy = await A.client.post<PropertyDetail>(`/v1/properties/${p.body.data.id}/duplicate`)
    expect((await A.client.del(`/v1/properties/${p.body.data.id}`)).body.data).toEqual({
      id: p.body.data.id,
      deleted: true,
    })
    expect(existsSync(source)).toBe(true)
    // Al borrar la última referencia sí se eliminan todas sus versiones.
    expect((await A.client.del(`/v1/properties/${copy.body.data.id}`)).status).toBe(200)
    expect(existsSync(source)).toBe(false)
  })

  it('rechaza tipo no permitido, contenido falso y archivo ausente', async () => {
    expect((await upload(A.client, PNG, 'application/x-msdownload', 'virus.exe')).status).toBe(415)
    const fake = await upload(A.client, new TextEncoder().encode('<html>hola</html>'), 'image/png')
    expect(fake.status).toBe(415)
    const empty = await A.client.call('POST', '/v1/properties/media', { form: new FormData() })
    expect(empty.status).toBe(400)
  })

  it('/media no permite salir del directorio', async () => {
    expect((await t.app.request('/media/..%2F..%2Fetc%2Fpasswd')).status).toBe(404)
  })
})

describe('sin límites de plan (0022: el trigger de BD ya no bloquea)', () => {
  it('aunque la función del plan devuelva 2, la tercera propiedad se crea (201)', async () => {
    const T = await registerTenant(t.app)
    await t.su`update public.tenants set plan = 'premium' where id = ${T.tenantId}`
    await t.su`create or replace function public.get_plan_property_limit(p_plan text) returns integer
      language sql immutable as $$ select case p_plan when 'premium' then 2 else null end::integer $$`
    try {
      expect((await T.client.post('/v1/properties', base)).status).toBe(201)
      expect((await T.client.post('/v1/properties', base)).status).toBe(201)
      // La traducción del mensaje del trigger a 402 sigue cubierta en middleware.test.ts; con
      // PLAN_LIMITS_ENABLED=true el límite lo aplica planGuard (catálogo: propiedades ilimitadas).
      expect((await T.client.post('/v1/properties', base)).status).toBe(201)
    } finally {
      await t.su`create or replace function public.get_plan_property_limit(p_plan text) returns integer
        language sql immutable as $$ select case p_plan when 'esencial' then null when 'premium' then null else null end::integer $$`
    }
  })
})

describe('tipo bodega', () => {
  it('se crea una bodega, se filtra por tipo y otro tenant no la ve', async () => {
    const res = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      title: `Bodega con muelle ${uniq()}`,
      propertyType: 'warehouse',
      bedrooms: 0,
    })
    expect(res.status).toBe(201)
    expect(res.body.data.propertyType).toBe('warehouse')
    const id = res.body.data.id

    const list = await A.client.get<Paginated<PropertyListItem>>(
      '/v1/properties?propertyType=warehouse&pageSize=100',
    )
    expect(list.status).toBe(200)
    expect(list.body.data.items.map((p) => p.id)).toContain(id)
    expect(list.body.data.items.every((p) => p.propertyType === 'warehouse')).toBe(true)

    const other = await B.client.get<Paginated<PropertyListItem>>(
      '/v1/properties?propertyType=warehouse&pageSize=100',
    )
    expect(other.body.data.items.map((p) => p.id)).not.toContain(id)

    // El CHECK de la base acepta `warehouse` y sigue rechazando tipos desconocidos.
    expect((await A.client.post('/v1/properties', { ...base, propertyType: 'finca' })).status).toBe(
      400,
    )
    await expect(
      t.admin`update public.properties set property_type = 'finca' where id = ${id}`,
    ).rejects.toThrow(/properties_property_type_check/)
  })
})
