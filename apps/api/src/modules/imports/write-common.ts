import type { ImportDuplicateMode, ImportRowError } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { PG, pgErrorOf } from '../../db/ops/pg-error'
import { AppError } from '../../lib/errors'

/*
 * Piezas comunes de la escritura por lotes: inserción en bloque con respaldo fila a fila
 * (si el bloque falla, cada fila va en su propio SAVEPOINT y solo las malas se rechazan) y
 * traducción de errores a motivos en español sin detalles internos.
 */

/** Contexto de escritura de un lote (todo dentro de la transacción RLS de quien importó). */
export interface WriteContext {
  tenantId: string
  userId: string
  importId: string
  duplicateMode: ImportDuplicateMode
  /** IP de quien confirmó (evidencia de la declaración de los leads). */
  declaredIp: string | null
}

export interface BatchOutcome {
  created: string[]
  updated: string[]
  skipped: number
  rejected: ImportRowError[]
}

export const emptyOutcome = (): BatchOutcome => ({
  created: [],
  updated: [],
  skipped: 0,
  rejected: [],
})

/** Motivo de rechazo de un error al guardar (nunca nombres de tablas ni restricciones). */
export function writeErrorReason(err: unknown): string {
  if (err instanceof AppError && err.status < 500) return err.message
  const pg = pgErrorOf(err)
  if (pg?.code === PG.uniqueViolation) return 'Ya existe un registro con ese código o contacto'
  if (pg?.code === PG.checkViolation) return 'Algún valor no está permitido'
  if (pg?.code === PG.foreignKeyViolation) return 'Hace referencia a un registro que no existe'
  return 'No se pudo guardar la fila'
}

const reject = (row: number, err: unknown): ImportRowError => ({
  row,
  field: null,
  message: writeErrorReason(err),
})

/**
 * Inserta en bloque; si falla, fila a fila con SAVEPOINT. Devuelve los ids creados por fila y
 * las filas rechazadas.
 */
export async function insertWithFallback<V>(
  tx: Tx,
  items: { row: number; values: V }[],
  insertMany: (sp: Tx, values: V[]) => Promise<{ id: string }[]>,
): Promise<{ ids: Map<number, string>; rejected: ImportRowError[] }> {
  const ids = new Map<number, string>()
  const rejected: ImportRowError[] = []
  if (items.length === 0) return { ids, rejected }
  try {
    const rows = await tx.transaction((sp) =>
      insertMany(
        sp,
        items.map((i) => i.values),
      ),
    )
    items.forEach((item, i) => {
      const id = rows[i]?.id
      if (id) ids.set(item.row, id)
    })
    return { ids, rejected }
  } catch {
    for (const item of items) {
      try {
        const [row] = await tx.transaction((sp) => insertMany(sp, [item.values]))
        if (row) ids.set(item.row, row.id)
      } catch (err) {
        rejected.push(reject(item.row, err))
      }
    }
    return { ids, rejected }
  }
}

/** Ejecuta una escritura de UNA fila en su propio SAVEPOINT; si falla, la rechaza. */
export async function inSavepoint<T>(
  tx: Tx,
  row: number,
  fn: (sp: Tx) => Promise<T>,
  rejected: ImportRowError[],
): Promise<T | null> {
  try {
    return await tx.transaction(fn)
  } catch (err) {
    rejected.push(reject(row, err))
    return null
  }
}

/** Solo los campos que la fila TRAE (modo actualizar). */
export function pickProvided<T extends object>(
  input: T,
  provided: ReadonlySet<string>,
): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([k]) => provided.has(k))) as Partial<T>
}
