import { sql } from 'drizzle-orm'
import { timestamp, uuid } from 'drizzle-orm/pg-core'

/** Clave primaria uuid generada en PostgreSQL (`gen_random_uuid()`, nativo desde PG13). */
export const id = () => uuid('id').primaryKey().defaultRandom()

/** `created_at timestamptz not null default now()`. */
export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

/**
 * `updated_at timestamptz not null default now()`. Lo mantiene el trigger
 * `update_updated_at()` (migración de funciones); no depende de la aplicación.
 */
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

/** Columnas de auditoría temporal estándar. */
export const timestamps = () => ({ createdAt: createdAt(), updatedAt: updatedAt() })

/** Arreglo vacío de texto (`'{}'::text[]`). */
export const emptyTextArray = sql`'{}'::text[]`

/** Construye `col IN ('a','b',...)` para restricciones CHECK con los valores literales. */
export function inList(column: string, values: readonly string[]) {
  const list = values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', ')
  return sql.raw(`${column} IN (${list})`)
}
