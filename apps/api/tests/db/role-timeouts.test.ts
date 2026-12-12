import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROLE_TIMEOUTS } from '../../src/db/migrator'
import { type Clients, connect } from '../support/db/helpers'

/*
 * el bootstrap fija topes por rol SOLO en la base que migra (ALTER ROLE … IN DATABASE):
 * los roles son del clúster y otras bases (desarrollo, otras pruebas) no deben heredarlos.
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

describe('topes por rol (statement_timeout)', () => {
  it('app_user y app_admin tienen sus topes en ESTA base; inmo_owner (migraciones) no', async () => {
    const rows = await c.owner<{ role: string; config: string[] }[]>`
      select r.rolname as role, s.setconfig as config
      from pg_db_role_setting s
      join pg_roles r on r.oid = s.setrole
      join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database()`
    const byRole = Object.fromEntries(rows.map((r) => [r.role, [...r.config].sort()]))
    for (const [role, settings] of Object.entries(ROLE_TIMEOUTS)) {
      expect(byRole[role], role).toEqual(
        Object.entries(settings)
          .map(([k, v]) => `${k}=${v}`)
          .sort(),
      )
    }
    expect(byRole.inmo_owner).toBeUndefined()
  })

  it('una sesión de app_user arranca con el tope', async () => {
    const [row] = await c.app<{ t: string }[]>`select current_setting('statement_timeout') as t`
    expect(row?.t).toBe('30s')
  })

  it('no se fijan para todo el clúster (sin base)', async () => {
    const rows = await c.owner<{ n: number }[]>`
      select count(*)::int as n from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
      where s.setdatabase = 0 and r.rolname in ('app_user', 'app_admin')`
    expect(rows[0]?.n).toBe(0)
  })
})
