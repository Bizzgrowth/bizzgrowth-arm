import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Clients, connect } from '../support/db/helpers'

/*
 * F2-B (migraciones 0330–0332): las tablas de plataforma de la IA (claves, cadena y
 * precios) tienen RLS forzada SIN políticas y solo app_admin las usa; app_user, app_public y
 * app_report no ven nada. `ai_usage_daily` sigue la regla de `ai_usage_monthly`. Siembra: los 4
 * proveedores sin clave y precios con su fuente oficial.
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

const PLATFORM_TABLES = ['ai_providers', 'ai_routing', 'ai_model_prices', 'platform_ai_alerts']

describe('tablas de plataforma de la IA', () => {
  it('RLS forzada y sin políticas', async () => {
    for (const t of PLATFORM_TABLES) {
      const [r] = await c.owner<{ rls: boolean; forced: boolean }[]>`
        select relrowsecurity as rls, relforcerowsecurity as forced
          from pg_class where oid = ${`public.${t}`}::regclass`
      expect(r, t).toEqual({ rls: true, forced: true })
      const pols = await c.owner`select 1 from pg_policies where tablename = ${t}`
      expect(pols, t).toEqual([])
    }
  })

  it('solo app_admin: sin borrar proveedores ni precios; la cadena sí se reemplaza', async () => {
    expect(await privileges('public.ai_providers', 'app_admin')).toEqual({
      s: true,
      i: true,
      u: true,
      d: false,
    })
    expect(await privileges('public.ai_model_prices', 'app_admin')).toMatchObject({ d: false })
    expect(await privileges('public.ai_routing', 'app_admin')).toMatchObject({ s: true, d: true })
    for (const role of ['app_user', 'app_public', 'app_report']) {
      for (const t of PLATFORM_TABLES) {
        expect(await privileges(`public.${t}`, role), `${role} ${t}`).toEqual({
          s: false,
          i: false,
          u: false,
          d: false,
        })
      }
    }
    for (const role of ['app_public', 'app_report']) {
      expect((await privileges('public.ai_usage_daily', role))?.s, role).toBe(false)
    }
  })

  it('siembra: 4 proveedores sin clave y precios con fuente y fecha', async () => {
    const providers = await c.admin<{ provider: string; key: string | null }[]>`
      select provider, api_key_encrypted as key from public.ai_providers order by provider`
    expect(providers.map((p) => p.provider)).toEqual(['anthropic', 'deepseek', 'gemini', 'openai'])
    const [flash] = await c.admin<{ i: string; c: string; o: string; src: string; at: string }[]>`
      select input_per_mtok::text as i, cached_input_per_mtok::text as c,
             output_per_mtok::text as o, source_url as src, verified_at::text as at
        from public.ai_model_prices where provider = 'deepseek' and model = 'deepseek-flash'`
    expect(flash).toEqual({
      i: '0.300000',
      c: '0.006000',
      o: '1.200000',
      src: 'https://api-docs.deepseek.com/quick_start/pricing',
      at: '2026-11-28',
    })
    const [n] = await c.admin<{ n: number }[]>`
      select count(distinct provider)::int as n from public.ai_model_prices`
    expect(n?.n).toBe(4)
  })

  it('CHECK: clave sin sus 4 caracteres, dirección no https o posición fuera de 1–4', async () => {
    await expect(
      c.admin`update public.ai_providers set api_key_encrypted = 'v1.x' where provider = 'openai'`,
    ).rejects.toThrow(/ai_providers_key_check/)
    await expect(
      c.admin`update public.ai_providers set base_url = 'http://x' where provider = 'openai'`,
    ).rejects.toThrow(/ai_providers_base_url_check/)
    await expect(
      c.admin`insert into public.ai_routing (position, provider, model) values (5, 'openai', 'x')`,
    ).rejects.toThrow(/ai_routing_position_check/)
  })

  it('avisos: destinos de la plataforma invisibles para app_user; los de la inmobiliaria, solo su admin', async () => {
    const pols = await c.owner<{ policyname: string; qual: string }[]>`
      select policyname, qual from pg_policies where tablename = 'ai_alert_targets' order by policyname`
    expect(pols.map((p) => p.policyname)).toEqual([
      'ai_alert_targets_app_delete',
      'ai_alert_targets_app_insert',
      'ai_alert_targets_app_select',
      'ai_alert_targets_app_update',
    ])
    expect(pols.every((p) => p.qual === null || /app_is_admin/.test(p.qual))).toBe(true)
    const inc = await c.owner<{ cmd: string }[]>`
      select cmd from pg_policies where tablename = 'ai_failure_incidents'`
    expect(inc.map((p) => p.cmd)).toEqual(['SELECT'])
    const [w] = await c.admin<
      { w: number }[]
    >`select window_minutes as w from public.platform_ai_alerts`
    expect(w?.w).toBe(15)
    await expect(c.admin`update public.platform_ai_alerts set window_minutes = 1`).rejects.toThrow(
      /platform_ai_alerts_window_check/,
    )
  })
})
