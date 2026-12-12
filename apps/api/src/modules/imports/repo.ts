import {
  type DataImport,
  IMPORT_ACTIVE_STATUSES,
  type ImportDuplicateMode,
  type ImportEntity,
  type ImportFormat,
  type ImportListQuery,
  type ImportRowError,
  type ImportStatus,
} from '@inmobiliaria/contracts'
import { and, asc, count, desc, eq, inArray, type SQL } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { dataImportFiles, dataImportRejections, dataImports, users } from '../../db/schema'

/* Acceso a datos de las importaciones. Funciones `(tx, …)` sin reglas ni HTTP. */

export type ImportRow = typeof dataImports.$inferSelect

export function toDataImport(
  r: ImportRow,
  creator: { id: string; fullName: string } | null,
): DataImport {
  return {
    id: r.id,
    entity: r.entity as ImportEntity,
    status: r.status as ImportStatus,
    fileName: r.fileName,
    format: r.format as ImportFormat,
    fileSize: r.fileSize,
    totalRows: r.totalRows,
    headers: r.headers,
    sample: r.sample,
    mapping: r.mapping,
    duplicateMode: r.duplicateMode as ImportDuplicateMode,
    processedRows: r.processedRows,
    result: {
      created: r.createdCount,
      updated: r.updatedCount,
      skipped: r.skippedCount,
      rejected: r.rejectedCount,
    },
    cancelRequested: r.cancelRequested,
    error: r.error,
    createdBy: creator,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
  }
}

const withCreator = {
  imp: dataImports,
  creatorName: users.fullName,
}

export async function findWithCreator(tx: Tx, id: string): Promise<DataImport | null> {
  const [r] = await tx
    .select(withCreator)
    .from(dataImports)
    .leftJoin(users, eq(users.id, dataImports.createdBy))
    .where(eq(dataImports.id, id))
  if (!r) return null
  return toDataImport(
    r.imp,
    r.imp.createdBy ? { id: r.imp.createdBy, fullName: r.creatorName ?? '' } : null,
  )
}

export async function findById(tx: Tx, id: string, lock = false): Promise<ImportRow | null> {
  const q = tx.select().from(dataImports).where(eq(dataImports.id, id))
  const [r] = lock ? await q.for('update') : await q
  return r ?? null
}

export async function list(
  tx: Tx,
  q: ImportListQuery,
): Promise<{ items: DataImport[]; total: number }> {
  const conds: SQL[] = []
  if (q.entity) conds.push(eq(dataImports.entity, q.entity))
  if (q.status === 'active') conds.push(inArray(dataImports.status, [...IMPORT_ACTIVE_STATUSES]))
  else if (q.status) conds.push(eq(dataImports.status, q.status))
  const where = conds.length ? and(...conds) : undefined
  const rows = await tx
    .select(withCreator)
    .from(dataImports)
    .leftJoin(users, eq(users.id, dataImports.createdBy))
    .where(where)
    .orderBy(desc(dataImports.createdAt), desc(dataImports.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize)
  const [t] = await tx.select({ n: count() }).from(dataImports).where(where)
  return {
    items: rows.map((r) =>
      toDataImport(
        r.imp,
        r.imp.createdBy ? { id: r.imp.createdBy, fullName: r.creatorName ?? '' } : null,
      ),
    ),
    total: t?.n ?? 0,
  }
}

export async function insert(
  tx: Tx,
  values: typeof dataImports.$inferInsert,
  file: Uint8Array,
): Promise<ImportRow> {
  const [row] = await tx.insert(dataImports).values(values).returning()
  if (!row) throw new Error('No se pudo registrar la importación')
  await tx.insert(dataImportFiles).values({
    importId: row.id,
    tenantId: row.tenantId,
    data: Buffer.from(file),
  })
  return row
}

export async function update(
  tx: Tx,
  id: string,
  values: Partial<typeof dataImports.$inferInsert>,
): Promise<ImportRow | null> {
  const [row] = await tx.update(dataImports).set(values).where(eq(dataImports.id, id)).returning()
  return row ?? null
}

export async function fileOf(tx: Tx, id: string): Promise<Uint8Array | null> {
  const [r] = await tx
    .select({ data: dataImportFiles.data })
    .from(dataImportFiles)
    .where(eq(dataImportFiles.importId, id))
  return r ? new Uint8Array(r.data) : null
}

export async function deleteFile(tx: Tx, id: string): Promise<void> {
  await tx.delete(dataImportFiles).where(eq(dataImportFiles.importId, id))
}

export async function insertRejections(
  tx: Tx,
  tenantId: string,
  importId: string,
  rows: { error: ImportRowError; cells: string[] }[],
): Promise<void> {
  if (rows.length === 0) return
  await tx.insert(dataImportRejections).values(
    rows.map((r) => ({
      tenantId,
      importId,
      rowNumber: r.error.row,
      reason: r.error.message.slice(0, 1000),
      cells: r.cells,
    })),
  )
}

export async function rejectionsOf(tx: Tx, importId: string) {
  return tx
    .select({
      row: dataImportRejections.rowNumber,
      reason: dataImportRejections.reason,
      cells: dataImportRejections.cells,
    })
    .from(dataImportRejections)
    .where(eq(dataImportRejections.importId, importId))
    .orderBy(asc(dataImportRejections.rowNumber), asc(dataImportRejections.createdAt))
}
