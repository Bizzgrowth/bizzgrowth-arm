import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, B, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * (migraciones 0220/0221): `properties.has_public_image` = la propiedad tiene al menos una
 * foto publicable (URL externa, o procesada con su multimedia `ready` y aprobada). La mantienen
 * triggers al cambiar `images` y al cambiar el estado de `property_media`; nadie la fija a mano.
 * El catálogo público filtra por ella (antes recalculaba las fotos de cada fila).
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

const admin = (t: ReturnType<typeof A>) => ({ ...t, role: 'admin' as const })

async function newProperty(tx: TxSql, tenantId: string, images: string[]): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${tenantId}, 'Casa de prueba', 'house', 'sale', 300000000, 'Bogotá', 'Cundinamarca', ${images})
    returning id`
  if (!row) throw new Error('sin propiedad')
  return row.id
}

async function flag(tx: TxSql, id: string): Promise<boolean | undefined> {
  const [row] = await tx<{ f: boolean }[]>`
    select has_public_image as f from public.properties where id = ${id}`
  return row?.f
}

const processedUrl = (tenantId: string, mediaId: string) =>
  `/media/${tenantId}/properties/${mediaId}/image.webp`

describe('properties.has_public_image', () => {
  it('URL externa: publicable al crear; sin fotos: no', async () => {
    await asTenant(c.app, admin(A()), async (tx) => {
      const ext = await newProperty(tx, A().tenantId, ['https://img.ejemplo.test/1.jpg'])
      const none = await newProperty(tx, A().tenantId, [])
      expect(await flag(tx, ext)).toBe(true)
      expect(await flag(tx, none)).toBe(false)
      // Cambiar las fotos recalcula.
      await tx`update public.properties set images = '{}' where id = ${ext}`
      expect(await flag(tx, ext)).toBe(false)
    })
  })

  // Como app_admin (BYPASSRLS): es quien procesa y modera la multimedia; una alta de app_user
  // nace en moderación `pending` (guardia) y no es publicable hasta aprobarse.
  it('foto procesada: solo cuando su multimedia queda lista; vuelve a false si falla o se borra', async () => {
    await asTenant(c.admin, null, async (tx) => {
      const mediaId = randomUUID()
      const url = processedUrl(A().tenantId, mediaId)
      const id = await newProperty(tx, A().tenantId, [url])
      expect(await flag(tx, id)).toBe(false)
      await tx`
        insert into public.property_media (id, tenant_id, kind, status, url, storage_key, mime_type, size_bytes)
        values (${mediaId}, ${A().tenantId}, 'image', 'processing', ${url}, ${`properties/${mediaId}/image.webp`}, 'image/webp', 1000)`
      expect(await flag(tx, id)).toBe(false)
      await tx`update public.property_media set status = 'ready' where id = ${mediaId}`
      expect(await flag(tx, id)).toBe(true)
      await tx`update public.property_media set status = 'failed' where id = ${mediaId}`
      expect(await flag(tx, id)).toBe(false)
      await tx`update public.property_media set status = 'ready' where id = ${mediaId}`
      expect(await flag(tx, id)).toBe(true)
      await tx`delete from public.property_media where id = ${mediaId}`
      expect(await flag(tx, id)).toBe(false)
    })
  })

  it('nadie lo fija a mano: un UPDATE con otro valor se recalcula', async () => {
    await asTenant(c.app, admin(A()), async (tx) => {
      const id = await newProperty(tx, A().tenantId, [processedUrl(A().tenantId, randomUUID())])
      await tx`update public.properties set has_public_image = true where id = ${id}`
      expect(await flag(tx, id)).toBe(false)
    })
  })

  it('la multimedia de OTRO tenant con la misma URL no publica la propiedad', async () => {
    await asTenant(c.app, admin(A()), async (tx) => {
      const id = await newProperty(tx, A().tenantId, [processedUrl(B().tenantId, randomUUID())])
      expect(await flag(tx, id)).toBe(false)
    })
  })

  it('la vista pública expone el indicador y app_public puede leerlo', async () => {
    const [row] = await c.owner<{ ok: boolean }[]>`
      select has_column_privilege('app_public', 'public.properties', 'has_public_image', 'SELECT') as ok`
    expect(row?.ok).toBe(true)
    const cols = await c.owner<{ column_name: string }[]>`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'public_catalog_properties'
        and column_name = 'has_public_image'`
    expect(cols).toHaveLength(1)
  })
})
