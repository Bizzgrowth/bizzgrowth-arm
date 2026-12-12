import { or, type SQL, sql } from 'drizzle-orm'
import type { PgTable, PgView } from 'drizzle-orm/pg-core'

/*
 * Búsqueda "contiene" sin tildes ni mayúsculas sobre las columnas normalizadas `search_*`
 * (migración 0250: columnas GENERADAS con `search_normalize` = unaccent(lower(…)) de los campos
 * unidos con chr(31)). La consulta solo compara con LIKE: nada de unaccent/lower por fila, y la
 * RLS no cambia (ver docs/arquitectura/ESCALA.md §4.7).
 *
 * Las columnas `search_*` NO están en el esquema Drizzle a propósito: así ningún `select()` de
 * la fila completa las lee ni las devuelve en la API (repiten, normalizado, texto de la fila).
 */

/** Columnas normalizadas por tabla (migración 0250). */
export type SearchColumnName = 'search_text' | 'search_address'

/** Referencia calificada `"tabla"."search_text"` (también sirve para la vista del catálogo). */
export function searchColumn(
  table: PgTable | PgView,
  column: SearchColumnName = 'search_text',
): SQL {
  return sql`${table}.${sql.identifier(column)}`
}

/**
 * Alguna de las columnas contiene el texto (normalizado como ellas). El patrón se calcula UNA vez
 * por consulta (subconsulta escalar = initplan): con el plan genérico de una sentencia preparada,
 * una función en el lado derecho del LIKE se evaluaría en cada fila.
 * `digits`: además, los dígitos del texto juntos ("300 012" → "300012"), como en teléfonos.
 */
export function matchesSearch(
  columns: SQL[],
  text: string,
  options: { digits?: boolean } = {},
): SQL {
  const conds = columns.map((c) => sql`${c} like (select public.search_like_pattern(${text}))`)
  const digits = text.replace(/\D/g, '')
  if (options.digits && digits.length >= 3 && digits !== text.trim()) {
    // Solo dígitos: no hay comodines que escapar.
    conds.push(...columns.map((c) => sql`${c} like ${`%${digits}%`}`))
  }
  return conds.length === 1 ? (conds[0] as SQL) : (or(...conds) as SQL)
}
