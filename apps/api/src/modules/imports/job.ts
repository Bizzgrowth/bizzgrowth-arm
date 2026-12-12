import {
  IMPORT_BATCH_SIZE,
  type ImportDuplicateMode,
  type ImportEntity,
  type ImportRowError,
  roleHasPermission,
  type UserRole,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { dataImports, users } from '../../db/schema'
import { auditSystem } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { contactHashKeys } from '../data-rights/contact-hash'
import { EXCLUSION_REASON } from './existing'
import { buildRows, fileDuplicates, type PlanContext, planRows } from './plan'
import * as repo from './repo'
import { parseTable } from './table'
import type { BatchOutcome, WriteContext } from './write-common'
import { writeLeads } from './write-leads'
import { writeOwners } from './write-owners'
import { writeProperties } from './write-properties'

/*
 * Trabajo `data-import` (pg-boss): procesa una importación confirmada por lotes de
 * `IMPORT_BATCH_SIZE` filas. Cada lote es UNA transacción RLS con el contexto de quien importó
 * (su rol actual: si ya no puede importar, la importación falla sin escribir nada más) que
 * guarda las filas, las rechazadas, el progreso (`processed_rows`, con bloqueo de la fila de la
 * importación: si dos trabajadores coinciden, cada lote se aplica una sola vez), una entrada de
 * auditoría con los ids del lote y UN evento de outbox agrupado para los efectos externos.
 * Reanudable: un reintento continúa desde `processed_rows`. Al terminar se borra el archivo.
 */

export interface ImportJob {
  tenantId: string
  importId: string
}

type Deps = Pick<AppDeps, 'data' | 'env' | 'logger'>

export type ImportJobResult = 'completed' | 'cancelled' | 'failed' | 'skipped'

const EXCLUSIONS = new Set<string>(Object.values(EXCLUSION_REASON))
const isExclusion = (message: string) => [...EXCLUSIONS].some((m) => message.includes(m))

const FAILED = 'Ocurrió un error al procesar la importación. Lo ya importado se conserva.'

async function finish(
  deps: Deps,
  job: ImportJob,
  status: 'completed' | 'cancelled' | 'failed',
  actor: string | null,
  error: string | null = null,
) {
  await deps.data.withSystem(async (tx) => {
    const [row] = await tx
      .update(dataImports)
      .set({ status, error, finishedAt: new Date(), sample: [] })
      .where(and(eq(dataImports.id, job.importId), eq(dataImports.tenantId, job.tenantId)))
      .returning()
    await repo.deleteFile(tx, job.importId)
    if (!row) return
    await auditSystem(tx, {
      tenantId: job.tenantId,
      actorUserId: actor,
      actorType: actor ? 'user' : 'system',
      action: `import.${status}`,
      entity: 'data_import',
      entityId: job.importId,
      diff: {
        entity: row.entity,
        rows: row.totalRows,
        processed: row.processedRows,
        created: row.createdCount,
        updated: row.updatedCount,
        skipped: row.skippedCount,
        rejected: row.rejectedCount,
      },
    })
  })
}

/** Agrupa los errores por fila (una fila rechazada = una línea del CSV, con todos sus motivos). */
function byRow(errors: ImportRowError[]): ImportRowError[] {
  const map = new Map<number, ImportRowError>()
  for (const e of errors) {
    const prev = map.get(e.row)
    map.set(e.row, prev ? { ...prev, message: `${prev.message}; ${e.message}` } : e)
  }
  return [...map.values()]
}

const WRITERS: Record<
  ImportEntity,
  (
    tx: Tx,
    ctx: WriteContext,
    planned: Awaited<ReturnType<typeof planRows>>,
    plan: PlanContext,
  ) => Promise<BatchOutcome>
> = {
  properties: (tx, ctx, planned, plan) =>
    writeProperties(tx, ctx, planned, plan.propertyIndex ?? new Map()),
  owners: (tx, ctx, planned) => writeOwners(tx, ctx, planned),
  leads: (tx, ctx, planned) => writeLeads(tx, ctx, planned),
}

export async function runImport(deps: Deps, job: ImportJob): Promise<ImportJobResult> {
  const log = deps.logger.child({ module: 'imports', importId: job.importId })
  const claimed = await deps.data.withSystem(async (tx) => {
    const [row] = await tx
      .update(dataImports)
      .set({ status: 'processing', startedAt: sql`coalesce(${dataImports.startedAt}, now())` })
      .where(
        and(
          eq(dataImports.id, job.importId),
          eq(dataImports.tenantId, job.tenantId),
          inArray(dataImports.status, ['queued', 'processing']),
        ),
      )
      .returning()
    if (!row?.createdBy) return row ? { row, creator: null } : null
    const [creator] = await tx
      .select({ id: users.id, role: users.role, active: users.isActive })
      .from(users)
      .where(and(eq(users.id, row.createdBy), eq(users.tenantId, job.tenantId)))
    return { row, creator: creator ?? null }
  })
  if (!claimed) return 'skipped'
  const { row: imp, creator } = claimed
  const entity = imp.entity as ImportEntity
  const role = creator?.role as UserRole | undefined
  if (
    !creator?.active ||
    !role ||
    !roleHasPermission(role, 'imports:manage') ||
    !roleHasPermission(role, `${entity}:write`)
  ) {
    await finish(deps, job, 'failed', null, 'Quien confirmó la importación ya no tiene permiso')
    return 'failed'
  }
  try {
    const bytes = await deps.data.withSystem((tx) => repo.fileOf(tx, job.importId))
    if (!bytes) {
      await finish(deps, job, 'failed', creator.id, 'El archivo ya no está disponible')
      return 'failed'
    }
    const table = await parseTable(bytes, imp.format as 'csv' | 'xlsx')
    const cellsByRow = new Map(table.rows.map((r) => [r.row, r.cells]))
    const built = buildRows(entity, imp.mapping, table.rows)
    const dup = fileDuplicates(entity, built)
    const plan: PlanContext = { tenantId: job.tenantId, hashKeys: contactHashKeys(deps.env) }
    const wctx: WriteContext = {
      tenantId: job.tenantId,
      userId: creator.id,
      importId: job.importId,
      duplicateMode: imp.duplicateMode as ImportDuplicateMode,
      declaredIp: imp.declaredIp,
    }
    const ctx = { tenantId: job.tenantId, userId: creator.id, role: role }
    for (let offset = imp.processedRows; offset < built.length; offset += IMPORT_BATCH_SIZE) {
      const step = await deps.data.withTenant(ctx, async (tx) => {
        const cur = await repo.findById(tx, job.importId, true)
        if (cur?.status !== 'processing' || cur.processedRows !== offset) return 'stale'
        if (cur.cancelRequested) return 'cancel'
        const slice = built.slice(offset, offset + IMPORT_BATCH_SIZE)
        const planned = await planRows(tx, plan, entity, slice, dup)
        const out = await WRITERS[entity](tx, wctx, planned, plan)
        const rejected = byRow(out.rejected)
        await repo.insertRejections(
          tx,
          job.tenantId,
          job.importId,
          // Ley 1581: de un contacto excluido (revocó, datos suprimidos) no se guarda nada más que
          // la fila y el motivo: sus datos no vuelven a la base ni por el CSV de rechazados.
          rejected.map((error) => ({
            error,
            cells: isExclusion(error.message) ? [] : (cellsByRow.get(error.row) ?? []),
          })),
        )
        await tx
          .update(dataImports)
          .set({
            processedRows: offset + slice.length,
            createdCount: sql`${dataImports.createdCount} + ${out.created.length}`,
            updatedCount: sql`${dataImports.updatedCount} + ${out.updated.length}`,
            skippedCount: sql`${dataImports.skippedCount} + ${out.skipped}`,
            rejectedCount: sql`${dataImports.rejectedCount} + ${rejected.length}`,
          })
          .where(eq(dataImports.id, job.importId))
        await auditSystem(tx, {
          tenantId: job.tenantId,
          actorUserId: creator.id,
          actorType: 'user',
          ip: imp.declaredIp,
          action: 'import.batch_processed',
          entity: 'data_import',
          entityId: job.importId,
          diff: {
            entity,
            fromRow: slice[0]?.row ?? null,
            toRow: slice[slice.length - 1]?.row ?? null,
            created: out.created,
            updated: out.updated,
            skipped: out.skipped,
            rejected: rejected.length,
          },
        })
        if (entity !== 'leads' && out.created.length + out.updated.length > 0) {
          await emitDomainEvent(tx, job.tenantId, 'import.batch_committed', {
            importId: job.importId,
            entity,
            created: out.created,
            updated: out.updated,
            offset,
          })
        }
        return 'ok'
      })
      if (step === 'stale') return 'skipped'
      if (step === 'cancel') {
        await finish(deps, job, 'cancelled', creator.id)
        return 'cancelled'
      }
    }
    await finish(deps, job, 'completed', creator.id)
    return 'completed'
  } catch (err) {
    log.error({ err }, 'importación fallida')
    await finish(deps, job, 'failed', creator.id, FAILED)
    return 'failed'
  }
}
