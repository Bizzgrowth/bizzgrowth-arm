import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '../../src/db/client'
import { pgErrorOf } from '../../src/db/ops/pg-error'
import { withPublicCatalog } from '../../src/db/ops/public-catalog'
import { ReportQueryError, runReportQuery } from '../../src/db/ops/report-query'
import { publicCatalogProperties, publicCatalogTenants } from '../../src/db/schema'
import { InvalidTenantContextError, withTenant } from '../../src/db/tenant'
import { A, asTenant, attempt, B, type Clients, connect, urls } from '../support/db/helpers'

let c: Clients
beforeAll(() => {
  c = connect()
})
afterAll(async () => {
  await c.close()
})

const ctxA = () => ({ ...A(), role: 'admin' as const })

async function reportError(query: string): Promise<string> {
  try {
    await runReportQuery(c.appDb.db, ctxA(), query)
  } catch (err) {
    if (err instanceof ReportQueryError) return 'rechazada'
    return pgErrorOf(err)?.code ?? 'desconocido'
  }
  return 'ok'
}

describe('rol app_report (chat text-to-SQL del dashboard)', () => {
  it('lee tablas de negocio solo del tenant del contexto', async () => {
    const rows = await runReportQuery(
      c.appDb.db,
      ctxA(),
      'select tenant_id, count(*)::int as n from leads group by tenant_id',
    )
    expect(rows).toEqual([{ tenant_id: A().tenantId, n: 7 }])
  })

  it('no puede leer tablas ni columnas secretas', async () => {
    for (const q of [
      'select * from api_keys',
      'select * from whatsapp_channels',
      'select * from integration_settings',
      'select * from audit_log',
      'select * from tenants',
      'select * from tenant_counters',
      'select * from auth."user"',
      'select password from auth.account',
      'select approval_token from appointments',
    ]) {
      expect(await reportError(q), q).toBe('42501')
    }
    // Columnas no secretas de appointments sí.
    const rows = await runReportQuery(
      c.appDb.db,
      ctxA(),
      'select count(*)::int as n from appointments',
    )
    expect(rows).toEqual([{ n: 7 }])
  })

  it('no puede cambiar de tenant con set_config ni escribir', async () => {
    expect(await reportError(`select set_config('app.tenant_id', '${B().tenantId}', true)`)).toBe(
      '42501',
    )
    expect(await reportError(`select set_config('role', 'app_user', true)`)).toBe('42501')
    expect(await reportError('delete from leads')).toBe('rechazada')
    expect(await reportError('with d as (delete from leads returning *) select * from d')).not.toBe(
      'ok',
    )
    expect(await reportError('select 1; delete from leads')).not.toBe('ok')
    const [row] =
      await c.admin`select count(*)::int as n from public.leads where tenant_id = ${A().tenantId}`
    expect(row?.n).toBe(7)
  })

  it('respeta statement_timeout y el tope de filas', async () => {
    try {
      await runReportQuery(c.appDb.db, ctxA(), 'select pg_sleep(2)', { timeoutMs: 200 })
      expect.unreachable()
    } catch (err) {
      expect(pgErrorOf(err)?.code).toBe('57014')
    }
    const rows = await runReportQuery(c.appDb.db, ctxA(), 'select * from messages', { maxRows: 3 })
    expect(rows).toHaveLength(3)
  })
})

describe('catálogo público (rol app_public)', () => {
  const allowedTenantCols = ['id', 'name', 'slug', 'logo_url', 'public_settings', 'contact_phone']
  const forbidden = [
    'settings',
    'bot_prompt',
    'plan',
    'owner_id',
    'created_by',
    'contact_for_visits',
    'view_count',
    'last_viewed_at',
    'credentials_encrypted',
    'email',
  ]

  it('las vistas no exponen columnas secretas', async () => {
    const cols = await c.admin<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and table_name in ('public_catalog_tenants', 'public_catalog_properties')`
    const tenantCols = cols
      .filter((r) => r.table_name === 'public_catalog_tenants')
      .map((r) => r.column_name)
    expect(tenantCols.sort()).toEqual([...allowedTenantCols].sort())
    for (const r of cols)
      expect(forbidden, `${r.table_name}.${r.column_name}`).not.toContain(r.column_name)
  })

  it('lista solo propiedades activas y el contacto público del tenant', async () => {
    const { props, tenant } = await withPublicCatalog(c.appDb.db, async (tx) => {
      const props = await tx
        .select()
        .from(publicCatalogProperties)
        .where(eq(publicCatalogProperties.tenantSlug, 'andina-propiedades'))
      const [tenant] = await tx
        .select()
        .from(publicCatalogTenants)
        .where(eq(publicCatalogTenants.slug, 'andina-propiedades'))
      return { props, tenant }
    })
    const [expected] = await c.admin`
      select count(*)::int as n from public.properties where tenant_id = ${A().tenantId} and status = 'active'`
    expect(props).toHaveLength(expected?.n as number)
    expect(props.every((p) => p.tenantId === A().tenantId)).toBe(true)
    expect(tenant?.contactPhone).toBe('+573001001001')
    expect(tenant?.name).toBe('Andina Propiedades')
  })

  it('app_public no lee columnas privadas de las tablas base ni otras tablas', async () => {
    await asTenant(c.app, null, async (tx) => {
      await tx`set local role app_public`
      for (const q of [
        'select settings from public.tenants',
        'select bot_prompt from public.tenants',
        'select plan from public.tenants',
        'select email from public.users',
        'select owner_id from public.properties',
        'select * from public.whatsapp_channels',
        'select * from public.leads',
        'select * from public.owners',
      ]) {
        const r = await attempt(tx, q)
        expect(r.ok ? 'ok' : r.code, q).toBe('42501')
      }
      const hidden = await attempt(
        tx,
        `select count(*)::int as n from public.properties where status <> 'active'`,
      )
      expect(hidden.ok && hidden.rows[0]?.n).toBe(0)
    })
  })

  it('app_user sin SET ROLE no lee las vistas públicas', async () => {
    await asTenant(c.app, ctxA(), async (tx) => {
      const r = await attempt(tx, 'select * from public.public_catalog_tenants')
      expect(r.ok ? 'ok' : r.code).toBe('42501')
    })
  })
})

describe('withTenant / withSystem', () => {
  it('el contexto es local a la transacción (la conexión vuelve limpia al pool)', async () => {
    const single = createDb(urls().app, { max: 1 })
    try {
      const seen = await withTenant(single.db, ctxA(), async (tx) => {
        const r = await tx.execute<{ t: string }>(
          sql`select current_setting('app.tenant_id', true) as t`,
        )
        return r[0]?.t
      })
      expect(seen).toBe(A().tenantId)
      const after = await single.db.execute<{ t: string | null }>(
        sql`select nullif(current_setting('app.tenant_id', true), '') as t`,
      )
      expect(after[0]?.t ?? null).toBeNull()
    } finally {
      await single.close()
    }
  })

  it('rechaza contextos inválidos antes de tocar la base', async () => {
    await expect(
      withTenant(c.appDb.db, { tenantId: 'x', userId: null, role: 'admin' }, async () => 1),
    ).rejects.toBeInstanceOf(InvalidTenantContextError)
    await expect(
      withTenant(
        c.appDb.db,
        { tenantId: A().tenantId, userId: null, role: 'root' as never },
        async () => 1,
      ),
    ).rejects.toBeInstanceOf(InvalidTenantContextError)
  })
})
