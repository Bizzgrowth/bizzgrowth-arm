import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { dataImportFiles, dataImportRejections, dataImports } from '../../db/schema'

/*
 * Limpieza de importaciones, en el mantenimiento diario (como app_admin, entre tenants):
 *  - borradores sin confirmar de más de 24 h → se cancelan y se borra su archivo;
 *  - archivos de importaciones ya terminadas (por si un fallo dejó alguno);
 *  - filas rechazadas (con los datos originales) de importaciones terminadas hace más de 30 días.
 * Plazos: 24 h y 30 días.
 */

const DRAFT_HOURS = 24
const REJECTIONS_DAYS = 30

export async function purgeImportData(deps: Pick<AppDeps, 'data'>, now = new Date()) {
  return deps.data.withSystem(async (tx) => {
    const draftLimit = new Date(now.getTime() - DRAFT_HOURS * 3600_000)
    const drafts = await tx
      .update(dataImports)
      .set({
        status: 'cancelled',
        error: 'Borrador vencido: no se confirmó en 24 horas y su archivo se borró.',
        finishedAt: now,
        sample: [],
      })
      .where(and(eq(dataImports.status, 'uploaded'), lt(dataImports.createdAt, draftLimit)))
      .returning({ id: dataImports.id })
    const files = await tx
      .delete(dataImportFiles)
      .where(
        inArray(
          dataImportFiles.importId,
          tx
            .select({ id: dataImports.id })
            .from(dataImports)
            .where(inArray(dataImports.status, ['completed', 'failed', 'cancelled'])),
        ),
      )
      .returning({ id: dataImportFiles.importId })
    const rejections = await tx
      .delete(dataImportRejections)
      .where(
        inArray(
          dataImportRejections.importId,
          tx
            .select({ id: dataImports.id })
            .from(dataImports)
            .where(
              lt(
                dataImports.finishedAt,
                sql`${now.toISOString()}::timestamptz - make_interval(days => ${REJECTIONS_DAYS})`,
              ),
            ),
        ),
      )
      .returning({ id: dataImportRejections.id })
    return { drafts: drafts.length, files: files.length, rejections: rejections.length }
  })
}
