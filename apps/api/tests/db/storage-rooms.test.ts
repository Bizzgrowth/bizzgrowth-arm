import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asTenant, attempt, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * (migraciones 0310/0311): `properties.storage_rooms` = cantidad de depósitos (cuarto útil;
 * no es dinero). Entero 0–100, NOT NULL, 0 por defecto. El portal (`app_public`) lo lee por la
 * vista `public_catalog_properties` (al final de la lista de columnas) sin ganar acceso a la
 * dirección ni a las coordenadas exactas (SEC-36).
 */

let c: Clients
const created: string[] = []
const CONTACT = { whatsapp_contact: '+573001234567' }

async function tenantWith(storage: number | null) {
  const tenantId = randomUUID()
  await c.admin`
    insert into public.tenants (id, name, slug, status, portal_enabled, public_settings)
    values (${tenantId}, 'salas-depositos', ${`salas-depositos-${tenantId.slice(0, 8)}`}, 'active', true,
      ${c.admin.json(CONTACT)})`
  created.push(tenantId)
  const [p] =
    storage === null
      ? await c.admin<{ id: string; storage_rooms: number }[]>`
          insert into public.properties (tenant_id, title, property_type, operation_type, price,
            city, state, address, status)
          values (${tenantId}, 'Apartamento 302', 'apartment', 'sale', 1000, 'Neiva', 'Huila',
            'Calle 1 # 2-3', 'active')
          returning id, storage_rooms`
      : await c.admin<{ id: string; storage_rooms: number }[]>`
          insert into public.properties (tenant_id, title, property_type, operation_type, price,
            city, state, address, status, storage_rooms)
          values (${tenantId}, 'Apartamento 302', 'apartment', 'sale', 1000, 'Neiva', 'Huila',
            'Calle 1 # 2-3', 'active', ${storage})
          returning id, storage_rooms`
  return { tenantId, propertyId: p?.id as string, storageRooms: p?.storage_rooms }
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

describe('properties.storage_rooms', () => {
  it('0 por defecto (también lo ya existente) y NOT NULL', async () => {
    const p = await tenantWith(null)
    expect(p.storageRooms).toBe(0)
    const [col] = await c.admin<{ is_nullable: string; column_default: string }[]>`
      select is_nullable, column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'properties' and column_name = 'storage_rooms'`
    expect(col).toEqual({ is_nullable: 'NO', column_default: '0' })
  })

  it('CHECK 0–100: rechaza negativos y cantidades absurdas', async () => {
    const p = await tenantWith(1)
    for (const v of [-1, 101]) {
      await expect(
        c.admin`update public.properties set storage_rooms = ${v} where id = ${p.propertyId}`,
      ).rejects.toMatchObject({ code: '23514' })
    }
  })

  it('app_public lee la cantidad por la vista y la columna, pero sigue sin la dirección (SEC-36)', async () => {
    const withOne = await tenantWith(1)
    const withNone = await tenantWith(0)
    await asPublic(async (tx) => {
      const rows = await tx<{ id: string; storage_rooms: number }[]>`
        select id, storage_rooms from public.public_catalog_properties
         where id in ${tx([withOne.propertyId, withNone.propertyId])}`
      expect(Object.fromEntries(rows.map((r) => [r.id, r.storage_rooms]))).toEqual({
        [withOne.propertyId]: 1,
        [withNone.propertyId]: 0,
      })
      const base = await attempt(tx, 'select storage_rooms from public.properties limit 1')
      expect(base.ok).toBe(true)
      const address = await attempt(tx, 'select address from public.properties limit 1')
      expect(address.ok ? 'ok' : address.code).toBe('42501')
    })
  })

  it('la vista la agrega AL FINAL (CREATE OR REPLACE conserva las columnas anteriores)', async () => {
    const cols = await c.admin<{ column_name: string }[]>`
      select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'public_catalog_properties'
       order by ordinal_position`
    const names = cols.map((r) => r.column_name)
    // (0328) agregó `status` después, también al final.
    expect(names.slice(-3)).toEqual(['search_text', 'storage_rooms', 'status'])
    expect(names).toContain('parking_spots')
  })
})
