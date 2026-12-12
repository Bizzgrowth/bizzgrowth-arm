import type { UserRole } from '@inmobiliaria/contracts'
import type postgres from 'postgres'
import { inject } from 'vitest'
import { createDb, createSqlClient, type DbHandle } from '../../../src/db/client'
import { pgErrorOf } from '../../../src/db/ops/pg-error'
import { seedId } from '../../../src/db/seed/ids'
import { urlsDeTrabajador } from './urls'

export type Sql = postgres.Sql
export type TxSql = postgres.TransactionSql

/** URLs de la base del trabajador actual (una copia de la base por trabajador de vitest). */
export const urls = () => urlsDeTrabajador(inject('dbUrls'))

/** Ids del seed (deterministas). */
export const seed = {
  tenant: (t: 'andina' | 'caribe') => seedId(`${t}:tenant`),
  user: (t: 'andina' | 'caribe', role: UserRole) => seedId(`${t}:user:${role}`),
  lead: (t: 'andina' | 'caribe', status: string) => seedId(`${t}:lead:${status}`),
}

export const A = () => ({ tenantId: seed.tenant('andina'), userId: seed.user('andina', 'admin') })
export const B = () => ({ tenantId: seed.tenant('caribe'), userId: seed.user('caribe', 'admin') })

export interface Clients {
  app: Sql
  admin: Sql
  owner: Sql
  appDb: DbHandle
  adminDb: DbHandle
  close(): Promise<void>
}

/** Clientes por rol contra la base de prueba. */
export function connect(): Clients {
  const u = urls()
  const app = createSqlClient(u.app, { max: 10 })
  const admin = createSqlClient(u.admin, { max: 4 })
  const owner = createSqlClient(u.owner, { max: 1 })
  const appDb = createDb(u.app, { max: 10 })
  const adminDb = createDb(u.admin, { max: 4 })
  return {
    app,
    admin,
    owner,
    appDb,
    adminDb,
    async close() {
      await Promise.all([
        app.end({ timeout: 5 }),
        admin.end({ timeout: 5 }),
        owner.end({ timeout: 5 }),
        appDb.close(),
        adminDb.close(),
      ])
    },
  }
}

const ROLLBACK = Symbol('rollback')

/**
 * Transacción como app_user con contexto de tenant que SIEMPRE se revierte
 * (las pruebas no alteran el seed). `ctx = null` => sin contexto (sin GUC).
 */
export async function asTenant<T>(
  sql: Sql,
  ctx: { tenantId: string; userId: string | null; role: UserRole } | null,
  fn: (tx: TxSql) => Promise<T>,
): Promise<T> {
  let result: T | undefined
  try {
    await sql.begin(async (tx) => {
      if (ctx) {
        await tx`select set_config('app.tenant_id', ${ctx.tenantId}, true),
                        set_config('app.user_id', ${ctx.userId ?? ''}, true),
                        set_config('app.role', ${ctx.role}, true)`
      }
      result = await fn(tx)
      throw ROLLBACK
    })
  } catch (err) {
    if (err !== ROLLBACK) throw err
  }
  return result as T
}

export type Attempt =
  | { ok: true; count: number; rows: Record<string, unknown>[] }
  | { ok: false; code: string; message: string }

/** Ejecuta en un savepoint y devuelve filas afectadas o el código de error de PostgreSQL. */
export async function attempt(tx: TxSql, query: string, params: unknown[] = []): Promise<Attempt> {
  try {
    const rows = await tx.savepoint((sp) =>
      sp.unsafe(query, params as postgres.ParameterOrJSON<never>[]),
    )
    return { ok: true, count: rows.count, rows: [...rows] as Record<string, unknown>[] }
  } catch (err) {
    const pg = pgErrorOf(err)
    if (!pg) throw err
    return { ok: false, code: pg.code, message: pg.message }
  }
}

/** Ids de tablas con columna tenant_id (tablas base del esquema public). */
export async function tenantTables(sql: Sql): Promise<string[]> {
  const rows = await sql<{ table_name: string }[]>`
    select c.table_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'
    order by c.table_name`
  return rows.map((r) => r.table_name)
}

/** Vector de 1536 dimensiones en formato literal de pgvector. */
export function vec(values: Record<number, number>): string {
  const arr = new Array<number>(1536).fill(0)
  for (const [i, v] of Object.entries(values)) arr[Number(i)] = v
  return `[${arr.join(',')}]`
}
