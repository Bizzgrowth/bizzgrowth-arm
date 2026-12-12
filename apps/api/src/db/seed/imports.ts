import { dataImportFiles, dataImportRejections, dataImports } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * dos importaciones por tenant — una TERMINADA (con una fila rechazada, para el CSV
 * descargable) y un BORRADOR de propietarios con su archivo (sin confirmar). Mínimo para que las
 * tablas tengan filas de los dos tenants (pruebas de RLS) y el historial del asistente no esté
 * vacío. Sin datos personales reales.
 */
export async function seedImports(ctx: SeedCtx, adminId: string) {
  const { tx, id, tenantId, base } = ctx
  const headers = ['Nombre', 'Celular']
  const done = id('import:owners-done')
  const draft = id('import:owners-draft')
  await tx
    .insert(dataImports)
    .values([
      {
        id: done,
        tenantId,
        entity: 'owners',
        status: 'completed',
        fileName: 'propietarios-ejemplo.csv',
        format: 'csv',
        fileSize: 64,
        totalRows: 2,
        headers,
        mapping: { name: 0, phone: 1 },
        processedRows: 2,
        createdCount: 0,
        skippedCount: 1,
        rejectedCount: 1,
        createdBy: adminId,
        createdAt: at(base, -2),
        startedAt: at(base, -2),
        finishedAt: at(base, -2),
      },
      {
        id: draft,
        tenantId,
        entity: 'owners',
        status: 'uploaded',
        fileName: 'propietarios-borrador.csv',
        format: 'csv',
        fileSize: 50,
        totalRows: 1,
        headers,
        sample: [['Propietario de ejemplo', '3000000000']],
        mapping: { name: 0, phone: 1 },
        createdBy: adminId,
      },
    ])
    .onConflictDoNothing()
  await tx
    .insert(dataImportRejections)
    .values({
      id: id('import:owners-done:rejection'),
      tenantId,
      importId: done,
      rowNumber: 3,
      reason: 'Celular: Es obligatorio',
      cells: ['Sin celular', ''],
    })
    .onConflictDoNothing()
  await tx
    .insert(dataImportFiles)
    .values({
      importId: draft,
      tenantId,
      data: Buffer.from('Nombre;Celular\nPropietario de ejemplo;3000000000\n', 'utf8'),
    })
    .onConflictDoNothing()
}
