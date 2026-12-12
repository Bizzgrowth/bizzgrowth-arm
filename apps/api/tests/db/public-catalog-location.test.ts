import { randomUUID } from 'node:crypto'
import { approximateCell, publicCoordinates } from '@inmobiliaria/contracts/geo-public'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asTenant, attempt, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * SEC-36 (migraciones 0265/0266): el rol del catálogo público (`app_public`) solo lee lo
 * que se publica, también si una consulta del portal se equivoca.
 *  - Sin `address`, `latitude` ni `longitude` de `properties`: lee `public_address` (solo con
 *    ubicación exacta) y `public_latitude/longitude` (con ubicación aproximada, el centro de la
 *    celda fija de SEC-10), columnas generadas por la base con el mismo cálculo que
 *    `approximateCell` de contracts.
 *  - Inmobiliarias con `public_settings.catalog_enabled = false` no existen para app_public
 *    (ni ellas ni sus propiedades ni su multimedia).
 */

let c: Clients
const created: string[] = []
const EXACT = { lat: 6.2087654, lng: -75.5678912 }
// sin número de contacto público la inmobiliaria no se publica; aquí se aísla SEC-36.
const CONTACT = { whatsapp_contact: '+573001234567' }

async function tenantWithProperty(catalogEnabled: boolean | null, precision: string) {
  const tenantId = randomUUID()
  const slug = `sec36-${tenantId.slice(0, 8)}`
  const settings =
    catalogEnabled === null ? CONTACT : { ...CONTACT, catalog_enabled: catalogEnabled }
  await c.admin`
    insert into public.tenants (id, name, slug, status, portal_enabled, public_settings)
    values (${tenantId}, 'SEC-36', ${slug}, 'active', true, ${c.admin.json(settings)})`
  created.push(tenantId)
  const [p] = await c.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, description, property_type, operation_type,
      price, city, state, zone, address, latitude, longitude, location_precision, status,
      moderation_status)
    values (${tenantId}, 'Casa del parque', 'Cerca al parque', 'house', 'sale', 1000, 'Medellín',
      'Antioquia', 'Laureles', 'Calle 10 # 43-21', ${EXACT.lat}, ${EXACT.lng}, ${precision},
      'active', 'approved')
    returning id`
  await c.admin`
    insert into public.property_media (tenant_id, kind, status, moderation_status, url,
      storage_key, mime_type, size_bytes)
    values (${tenantId}, 'image', 'ready', 'approved',
      ${`/media/${tenantId}/properties/${p?.id}/image.webp`},
      ${`${tenantId}/properties/${p?.id}/image.webp`}, 'image/webp', 10)`
  return { tenantId, slug, propertyId: p?.id as string }
}

const asPublic = <T>(fn: (tx: TxSql) => Promise<T>) =>
  asTenant(c.app, null, async (tx) => {
    await tx`set local role app_public`
    return fn(tx)
  })

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  for (const id of created) await c.admin`delete from public.tenants where id = ${id}`
  await c.close()
})

describe('SEC-36: ubicación que lee app_public', () => {
  it('no lee la dirección ni las coordenadas exactas de la tabla base (sí las publicables)', async () => {
    await asPublic(async (tx) => {
      for (const col of ['address', 'latitude', 'longitude', 'search_address', '*']) {
        const q = `select ${col} from public.properties limit 1`
        const r = await attempt(tx, q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
      const ok = await attempt(
        tx,
        'select public_address, public_latitude, public_longitude from public.properties limit 1',
      )
      expect(ok.ok).toBe(true)
    })
    const [priv] = await c.admin<{ address: boolean; lat: boolean; lng: boolean; pub: boolean }[]>`
      select has_column_privilege('app_public', 'public.properties', 'address', 'SELECT') as address,
             has_column_privilege('app_public', 'public.properties', 'latitude', 'SELECT') as lat,
             has_column_privilege('app_public', 'public.properties', 'longitude', 'SELECT') as lng,
             has_column_privilege('app_public', 'public.properties', 'public_latitude', 'SELECT') as pub`
    expect(priv).toEqual({ address: false, lat: false, lng: false, pub: true })
  })

  it('la vista publica el centro de la celda (aproximada) o el punto y la dirección (exacta)', async () => {
    const approx = await tenantWithProperty(null, 'approximate')
    const exact = await tenantWithProperty(true, 'exact')
    const rows = await asPublic(
      (tx) =>
        tx<{ id: string; address: string | null; latitude: string; longitude: string }[]>`
        select id, address, latitude::text, longitude::text from public.public_catalog_properties
        where id in (${approx.propertyId}, ${exact.propertyId})`,
    )
    const byId = new Map(rows.map((r) => [r.id, r]))
    const a = byId.get(approx.propertyId)
    const cell = approximateCell(EXACT.lat, EXACT.lng)
    expect(a?.address).toBeNull()
    expect(Number(a?.latitude)).toBe(cell.latitude)
    expect(Number(a?.longitude)).toBe(cell.longitude)
    // La API vuelve a aplicar `publicCoordinates` sobre el centro: obtiene el mismo punto.
    expect(publicCoordinates(Number(a?.latitude), Number(a?.longitude), 'approximate')).toEqual(
      cell,
    )
    const e = byId.get(exact.propertyId)
    expect(e?.address).toBe('Calle 10 # 43-21')
    expect(Number(e?.latitude)).toBe(EXACT.lat)
    expect(Number(e?.longitude)).toBe(EXACT.lng)
  })

  it('la celda de la base coincide con la de contracts (puntos de Colombia y extremos)', async () => {
    const pts: [number, number][] = [
      [0, 0],
      [-89.9999, 179.9999],
      [89.9999, -180],
      [4.711, -74.0721],
      [10.3910485, -75.4794257],
      [-4.2153, -69.9406],
    ]
    let seedN = 7
    const rnd = () => {
      seedN = (seedN * 16807) % 2147483647
      return seedN / 2147483647
    }
    for (let i = 0; i < 300; i++) pts.push([-4.3 + rnd() * 17, -79 + rnd() * 12.3])
    const lats = pts.map(([lat]) => lat.toFixed(8))
    const lngs = pts.map(([, lng]) => lng.toFixed(8))
    const rows = await c.admin<{ i: number; lat: string; lng: string }[]>`
      select i::int, public.public_location_latitude(lat, lng, 'approximate')::text as lat,
             public.public_location_longitude(lat, lng, 'approximate')::text as lng
      from unnest(${lats}::numeric[], ${lngs}::numeric[]) with ordinality as u(lat, lng, i)
      order by i`
    for (const r of rows) {
      const [lat, lng] = pts[r.i - 1] as [number, number]
      const cell = approximateCell(Number(lat.toFixed(8)), Number(lng.toFixed(8)))
      expect([Number(r.lat), Number(r.lng)], `${lat},${lng}`).toEqual([
        cell.latitude,
        cell.longitude,
      ])
    }
    const [nulls] = await c.admin<{ a: string | null; b: string | null; e: string | null }[]>`
      select public.public_location_latitude(null, -75, 'approximate')::text as a,
             public.public_location_longitude(6, null, 'exact')::text as b,
             public.public_location_latitude(6.25, -75.5, 'exact')::text as e`
    expect(nulls).toEqual({ a: null, b: null, e: '6.25' })
  })

  it('mover el punto o cambiar la precisión recalcula lo publicable', async () => {
    const p = await tenantWithProperty(null, 'approximate')
    await c.admin`update public.properties set location_precision = 'exact', latitude = 4.7,
                  longitude = -74.1, address = '  Cra 7 # 1-2 ' where id = ${p.propertyId}`
    const [row] = await asPublic(
      (tx) => tx<{ address: string; latitude: string; longitude: string }[]>`
        select address, latitude::text, longitude::text from public.public_catalog_properties
        where id = ${p.propertyId}`,
    )
    expect(row).toEqual({
      address: 'Cra 7 # 1-2',
      latitude: '4.70000000',
      longitude: '-74.10000000',
    })
  })
})

describe('SEC-36: catálogo apagado', () => {
  it('una inmobiliaria con el catálogo apagado no existe para app_public', async () => {
    const off = await tenantWithProperty(false, 'exact')
    const counts = () =>
      asPublic(async (tx) => {
        const [r] = await tx<{ t: number; p: number; m: number; vt: number; vp: number }[]>`
          select (select count(*)::int from public.tenants where id = ${off.tenantId}) as t,
                 (select count(*)::int from public.properties where tenant_id = ${off.tenantId}) as p,
                 (select count(*)::int from public.property_media where tenant_id = ${off.tenantId}) as m,
                 (select count(*)::int from public.public_catalog_tenants where id = ${off.tenantId}) as vt,
                 (select count(*)::int from public.public_catalog_properties where tenant_id = ${off.tenantId}) as vp`
        return r
      })
    expect(await counts()).toEqual({ t: 0, p: 0, m: 0, vt: 0, vp: 0 })
    // Encenderlo (o quitar la clave: por defecto está encendido) lo devuelve.
    await c.admin`update public.tenants set public_settings = ${c.admin.json({ ...CONTACT, catalog_enabled: true })}
                  where id = ${off.tenantId}`
    expect(await counts()).toEqual({ t: 1, p: 1, m: 1, vt: 1, vp: 1 })
    await c.admin`update public.tenants set public_settings = ${c.admin.json(CONTACT)}
                  where id = ${off.tenantId}`
    expect((await counts())?.vp).toBe(1)
  })

  it('la búsqueda de texto del portal sigue funcionando sobre la vista', async () => {
    const p = await tenantWithProperty(null, 'approximate')
    const rows = await asPublic(
      (tx) => tx<{ id: string }[]>`
        select id from public.public_catalog_properties
        where tenant_id = ${p.tenantId} and search_text like public.search_like_pattern('PARQUE')`,
    )
    expect(rows.map((r) => r.id)).toEqual([p.propertyId])
  })
})
