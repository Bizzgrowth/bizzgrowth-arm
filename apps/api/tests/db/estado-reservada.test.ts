import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asTenant, attempt, type Clients, connect, type TxSql } from '../support/db/helpers'

/*
 * (migraciones 0327/0328): estado `reserved`. CHECK del estado y de
 * `notification_logs.related_type`; `app_public` ve `active` y `reserved` (vista y política) y
 * nada más; SEC-36 intacto (sin dirección ni coordenadas exactas); índices parciales del portal
 * con el MISMO predicado que la vista.
 */

let c: Clients
const created: string[] = []
const CONTACT = { whatsapp_contact: '+573001234567' }

async function tenantWith(statuses: string[]) {
  const tenantId = randomUUID()
  await c.admin`
    insert into public.tenants (id, name, slug, status, portal_enabled, public_settings)
    values (${tenantId}, 'estado-reservada', ${`estado-reservada-${tenantId.slice(0, 8)}`}, 'active', true,
      ${c.admin.json(CONTACT)})`
  created.push(tenantId)
  const ids: Record<string, string> = {}
  for (const status of statuses) {
    const [p] = await c.admin<{ id: string }[]>`
      insert into public.properties (tenant_id, title, property_type, operation_type, price,
        city, state, address, status)
      values (${tenantId}, ${`Apto ${status}`}, 'apartment', 'sale', 1000, 'Chía',
        'Cundinamarca', 'Calle 1 # 2-3', ${status})
      returning id`
    ids[status] = p?.id as string
  }
  return { tenantId, ids }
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

describe('Estado reservada', () => {
  it('el CHECK admite `reserved` y sigue rechazando estados inventados', async () => {
    const t = await tenantWith(['reserved'])
    await expect(
      c.admin`update public.properties set status = 'separada' where id = ${t.ids.reserved ?? ''}`,
    ).rejects.toMatchObject({ code: '23514' })
    await c.admin`insert into public.notification_logs
      (tenant_id, channel, recipient_name, recipient_type, related_type, related_id, status)
      values (${t.tenantId}, 'email', 'Dueña', 'client', 'property', ${t.ids.reserved ?? ''}, 'sent')`
  })

  it('app_public ve activa y reservada (con su estado); vendida, arrendada e inactiva no', async () => {
    const t = await tenantWith(['active', 'reserved', 'sold', 'rented', 'inactive'])
    await asPublic(async (tx) => {
      const view = await tx<{ id: string; status: string }[]>`
        select id, status from public.public_catalog_properties where tenant_id = ${t.tenantId}`
      expect(Object.fromEntries(view.map((r) => [r.status, r.id]))).toEqual({
        active: t.ids.active,
        reserved: t.ids.reserved,
      })
      const base = await tx<{ status: string }[]>`
        select status from public.properties where tenant_id = ${t.tenantId} order by status`
      expect(base.map((r) => r.status)).toEqual(['active', 'reserved'])
      // SEC-36: sigue sin la dirección ni las coordenadas exactas.
      const address = await attempt(tx, 'select address from public.properties limit 1')
      expect(address.ok ? 'ok' : address.code).toBe('42501')
      const lat = await attempt(tx, 'select latitude from public.properties limit 1')
      expect(lat.ok ? 'ok' : lat.code).toBe('42501')
    })
  })

  it('los índices parciales del portal usan el predicado de la vista', async () => {
    const rows = await c.admin<{ indexname: string; indexdef: string }[]>`
      select indexname, indexdef from pg_indexes
       where schemaname = 'public' and indexname like 'idx_properties_public_%'`
    expect(rows).toHaveLength(3)
    for (const r of rows) {
      expect(r.indexdef).toContain(`status = ANY (ARRAY['active'::text, 'reserved'::text])`)
    }
    const [view] = await c.admin<{ def: string }[]>`
      select pg_get_viewdef('public.public_catalog_properties'::regclass) as def`
    expect(view?.def).toContain(`status = ANY (ARRAY['active'::text, 'reserved'::text])`)
  })
})
