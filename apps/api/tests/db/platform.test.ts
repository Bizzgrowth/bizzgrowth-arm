import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { A, asTenant, attempt, type Clients, connect, seed } from '../support/db/helpers'

/*
 * Estructura de seguridad de la consola de plataforma (migraciones 0070/0071):
 *  - `platform_admins`: la escribe SOLO el dueño (CLI); app_admin solo lee; el resto, nada.
 *  - `partner_requests`: tabla de plataforma sin tenant, RLS forzada sin políticas, solo app_admin
 *    (sin DELETE).
 *  - `tenants.status`, `suspended_at/reason` y `portal_enabled`: fuera del UPDATE de app_user (la inmobiliaria no
 *    se reactiva ni se publica sola); app_public solo ve inmobiliarias activas y publicadas.
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

async function privileges(table: string, role: string) {
  const [row] = await c.owner<
    { s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }[]
  >`select has_table_privilege(${role}, ${table}, 'SELECT') as s,
           has_table_privilege(${role}, ${table}, 'INSERT') as i,
           has_table_privilege(${role}, ${table}, 'UPDATE') as u,
           has_table_privilege(${role}, ${table}, 'DELETE') as d,
           has_table_privilege(${role}, ${table}, 'TRUNCATE') as t`
  return row
}

async function policies(table: string) {
  return c.owner<{ policyname: string; qual: string | null; roles: string[] }[]>`
    select policyname, qual, roles::text[] as roles from pg_policies
     where schemaname = 'public' and tablename = ${table}`
}

describe('platform_admins', () => {
  it('RLS habilitada sin políticas; app_admin solo SELECT; app_user/app_public/app_report nada', async () => {
    const [rls] = await c.owner<{ rls: boolean }[]>`
      select relrowsecurity as rls from pg_class where oid = 'public.platform_admins'::regclass`
    expect(rls?.rls).toBe(true)
    expect(await policies('platform_admins')).toEqual([])
    expect(await privileges('public.platform_admins', 'app_admin')).toEqual({
      s: true,
      i: false,
      u: false,
      d: false,
      t: false,
    })
    for (const role of ['app_user', 'app_public', 'app_report']) {
      expect(await privileges('public.platform_admins', role), role).toEqual({
        s: false,
        i: false,
        u: false,
        d: false,
        t: false,
      })
    }
  })

  it('el dueño (CLI) la escribe; borrar el usuario de auth borra su rol', async () => {
    const [u] = await c.admin<{ id: string }[]>`
      insert into auth."user" (name, email) values ('Temporal', ${`tmp-${Date.now()}@plataforma.test`})
      returning id`
    await c.owner`insert into public.platform_admins (user_id, granted_by) values (${u?.id ?? ''}, 'test')`
    await expect(
      c.owner`insert into public.platform_admins (user_id, role, granted_by) values (${u?.id ?? ''}, 'root', 'x')`,
    ).rejects.toThrow()
    await c.admin`delete from auth."user" where id = ${u?.id ?? ''}`
    const rows = await c.owner`select 1 from public.platform_admins where user_id = ${u?.id ?? ''}`
    expect(rows).toHaveLength(0)
  })
})

describe('partner_requests', () => {
  it('RLS forzada sin políticas; app_admin sin DELETE; nadie más tiene acceso', async () => {
    const [rls] = await c.owner<{ rls: boolean; forced: boolean }[]>`
      select relrowsecurity as rls, relforcerowsecurity as forced
        from pg_class where oid = 'public.partner_requests'::regclass`
    expect(rls).toEqual({ rls: true, forced: true })
    expect(await policies('partner_requests')).toEqual([])
    expect(await privileges('public.partner_requests', 'app_admin')).toMatchObject({
      s: true,
      i: true,
      u: true,
      d: false,
    })
    for (const role of ['app_user', 'app_public', 'app_report']) {
      expect((await privileges('public.partner_requests', role))?.s, role).toBe(false)
    }
  })

  it('columnas de revisión de la plataforma (notas, revisor, fecha)', async () => {
    const cols = await c.owner<{ column_name: string }[]>`
      select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'partner_requests'`
    expect(cols.map((r) => r.column_name)).toEqual(
      expect.arrayContaining(['notes', 'reviewed_by', 'reviewed_at', 'status', 'consent_at']),
    )
  })
})

describe('tenants: estado y publicación los decide la plataforma', () => {
  it('app_user no puede actualizar status, suspended_* ni portal_enabled', async () => {
    for (const column of ['status', 'suspended_at', 'suspended_reason', 'portal_enabled']) {
      const [row] = await c.owner<{ ok: boolean }[]>`
        select has_column_privilege('app_user', 'public.tenants', ${column}, 'UPDATE') as ok`
      expect(row?.ok, column).toBe(false)
    }
    await asTenant(c.app, { ...A(), role: 'admin' }, async (tx) => {
      const r = await attempt(tx, `update public.tenants set status = 'active' where id = $1`, [
        A().tenantId,
      ])
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('42501')
    })
  })

  it('app_public: solo inmobiliarias activas y publicadas (tenants, properties y media)', async () => {
    const [tenant] = await policies('tenants').then((p) =>
      p.filter((x) => x.policyname === 'tenants_public_select'),
    )
    expect(tenant?.roles).toEqual(['app_public'])
    expect(tenant?.qual).toMatch(/status = 'active'/)
    expect(tenant?.qual).toMatch(/portal_enabled/)
    for (const [table, name] of [
      ['properties', 'properties_public_select'],
      ['property_media', 'property_media_public_select'],
    ] as const) {
      const [p] = (await policies(table)).filter((x) => x.policyname === name)
      // (0221): `tenant_id IN (SELECT … FROM tenants)` (una vez, en un hash) en lugar del
      // EXISTS por fila; la política de tenants de app_public sigue aplicando dentro.
      expect(p?.qual, name).toMatch(/tenant_id IN \( SELECT t\.id\s+FROM tenants t\)/)
    }
  })

  it('suspender oculta sus propiedades a app_public (y reactivar las devuelve)', async () => {
    const andina = seed.tenant('andina')
    const visible = async () => {
      const rows = await c.app.begin(async (tx) => {
        await tx`set local role app_public`
        return tx`select count(*)::int as n from public.public_catalog_properties
                   where tenant_id = ${andina}`
      })
      return Number(rows[0]?.n ?? 0)
    }
    const before = await visible()
    expect(before).toBeGreaterThan(0)
    try {
      await c.admin`update public.tenants set status = 'suspended' where id = ${andina}`
      expect(await visible()).toBe(0)
      await c.admin`update public.tenants set status = 'active', portal_enabled = false where id = ${andina}`
      expect(await visible()).toBe(0)
    } finally {
      await c.admin`update public.tenants set status = 'active', portal_enabled = true where id = ${andina}`
    }
    expect(await visible()).toBe(before)
  })

  it('audit_log admite el actor `platform`', async () => {
    const [row] = await c.owner<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint
       where conname = 'audit_log_actor_type_check'`
    expect(row?.def).toContain("'platform'")
  })
})
