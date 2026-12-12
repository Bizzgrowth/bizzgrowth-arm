import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect } from '../support/db/helpers'

/*
 * (migraciones 0440–0441): los avisos del servidor viven en tablas de PLATAFORMA (sin
 * tenant): RLS forzada SIN políticas, solo app_admin; app_user, app_public y app_report no ven
 * nada. Ajustes: una fila con los valores por defecto documentados y límites en la base. El tema
 * `infra` se admite en los destinos.
 */

let c: Clients

beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

async function privileges(table: string, role: string) {
  const [row] = await c.owner<{ s: boolean; i: boolean; u: boolean; d: boolean }[]>`
    select has_table_privilege(${role}, ${table}, 'SELECT') as s,
           has_table_privilege(${role}, ${table}, 'INSERT') as i,
           has_table_privilege(${role}, ${table}, 'UPDATE') as u,
           has_table_privilege(${role}, ${table}, 'DELETE') as d`
  return row
}

const TABLES = ['platform_infra_alerts', 'infra_alert_state']

describe('avisos del servidor: tablas de plataforma', () => {
  it('RLS forzada y sin políticas', async () => {
    for (const t of TABLES) {
      const [r] = await c.owner<{ rls: boolean; forced: boolean }[]>`
        select relrowsecurity as rls, relforcerowsecurity as forced
          from pg_class where oid = ${`public.${t}`}::regclass`
      expect(r, t).toEqual({ rls: true, forced: true })
      expect(await c.owner`select 1 from pg_policies where tablename = ${t}`, t).toEqual([])
    }
  })

  it('solo app_admin (los ajustes no se borran; los avisos abiertos sí)', async () => {
    expect(await privileges('public.platform_infra_alerts', 'app_admin')).toEqual({
      s: true,
      i: true,
      u: true,
      d: false,
    })
    expect(await privileges('public.infra_alert_state', 'app_admin')).toEqual({
      s: true,
      i: true,
      u: true,
      d: true,
    })
    for (const role of ['app_user', 'app_public', 'app_report']) {
      for (const t of TABLES) {
        expect(await privileges(`public.${t}`, role), `${role} ${t}`).toEqual({
          s: false,
          i: false,
          u: false,
          d: false,
        })
      }
    }
  })

  it('fila única con los valores por defecto y límites en la base', async () => {
    const [row] = await c.admin<
      {
        enabled: boolean
        disk_percent: number
        memory_percent: number
        cert_days: number
        backup_hours: number
        repeat_minutes: number
      }[]
    >`select enabled, disk_percent, memory_percent, cert_days, backup_hours, repeat_minutes
        from public.platform_infra_alerts where id = 1`
    expect(row).toBeDefined()
    await expect(
      c.admin`update public.platform_infra_alerts set disk_percent = 10`,
    ).rejects.toThrow(/platform_infra_alerts_disk_check/)
    await expect(
      c.admin`update public.platform_infra_alerts set repeat_minutes = 1`,
    ).rejects.toThrow(/platform_infra_alerts_repeat_check/)
  })

  it('los destinos admiten el tema infra y rechazan uno desconocido', async () => {
    await expect(
      c.admin`insert into public.ai_alert_targets (kind, value, topics) values ('email', 'x@infra.test', ARRAY['servidor']::text[])`,
    ).rejects.toThrow(/ai_alert_targets_topics_check/)
    await c.admin`insert into public.ai_alert_targets (kind, value, topics) values ('email', 'infra@infra.test', ARRAY['infra']::text[])`
    await c.admin`delete from public.ai_alert_targets where value = 'infra@infra.test'`
  })
})
