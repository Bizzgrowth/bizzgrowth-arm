import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

export type Schema = typeof schema
/** Base Drizzle tipada con el esquema completo. */
export type Db = PostgresJsDatabase<Schema>
/** Transacción Drizzle (lo que recibe el callback de `db.transaction`). */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
/** Cualquiera de los dos: útil para repositorios que aceptan ambos. */
export type DbOrTx = Db | Tx

export interface Database {
  /** Lanza si la base no responde. */
  ping(): Promise<void>
  close(): Promise<void>
}

export interface PoolOptions {
  /** Conexiones máximas del pool (por defecto 10). */
  max?: number
}

/** Cliente postgres.js con la configuración común del proyecto. */
export function createSqlClient(url: string, { max = 10 }: PoolOptions = {}) {
  return postgres(url, {
    max,
    connect_timeout: 5,
    idle_timeout: 20,
    onnotice: () => {},
  })
}

export interface DbHandle extends Database {
  db: Db
}

/** Pool + Drizzle sobre una URL (`DATABASE_URL` = app_user, `DATABASE_ADMIN_URL` = app_admin). */
export function createDb(url: string, options?: PoolOptions): DbHandle {
  const client = createSqlClient(url, options)
  const db = drizzle(client, { schema })
  return {
    db,
    async ping() {
      await client`select 1`
    },
    close: () => client.end({ timeout: 5 }),
  }
}

/** Conexión con el rol de aplicación (`DATABASE_URL`, rol `app_user`). */
export function createDatabase(url: string): Database {
  const { ping, close } = createDb(url)
  return { ping, close }
}
