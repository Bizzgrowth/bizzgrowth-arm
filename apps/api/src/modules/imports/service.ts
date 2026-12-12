import { isIP } from 'node:net'
import {
  autoMapColumns,
  CONSENT_TEXTS,
  type DataImport,
  IMPORT_ACTIVE_STATUSES,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  IMPORT_PREVIEW_MAX_ERRORS,
  type ImportConfirmInput,
  type ImportEntity,
  type ImportListQuery,
  type ImportMapping,
  type ImportPreview,
  LEAD_DATA_AUTHORIZATION_MESSAGE,
  type Paginated,
  paginated,
  roleHasPermission,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, lt } from 'drizzle-orm'
import type { Env } from '../../config/env'
import type { Tx } from '../../db/client'
import { PG, pgErrorOf } from '../../db/ops/pg-error'
import { dataImports } from '../../db/schema'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { AppError, errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { contactHashKeys } from '../data-rights/contact-hash'
import { EXCLUSION_REASON } from './existing'
import { buildRows, fileDuplicates, planRows } from './plan'
import * as repo from './repo'
import { missingRequired } from './rows'
import { detectFormat, isFileError, parseTable, TableLimitError } from './table'

/*
 * Importación masiva: subir, ver, vista previa, confirmar y cancelar. Todo con la
 * transacción RLS de quien importa (`scope.db`). El trabajo pesado va en segundo plano
 * (`job.ts`), encolado por outbox en la MISMA transacción que la confirmación.
 */

type Deps = { env: Pick<Env, 'APP_ENCRYPTION_KEY' | 'APP_ENCRYPTION_KEY_PREVIOUS'> }

const NOT_FOUND = 'Importación'
const EXCLUSION_MESSAGES = new Set<string>(Object.values(EXCLUSION_REASON))
/** Una importación "en curso" sin avances en este tiempo se da por caída (no bloquea más). */
const STALE_MS = 2 * 60 * 60 * 1000

/** Además de `imports:manage`, el rol debe poder crear ESA entidad (defensa en profundidad). */
export function assertCanImport(scope: Scope, entity: ImportEntity) {
  if (!roleHasPermission(scope.auth.role, `${entity}:write`)) throw errors.forbidden()
}

function fileError(err: unknown): never {
  if (err instanceof TableLimitError) throw errors.validation(err.message)
  if (isFileError(err)) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', err.message)
  throw err
}

export async function uploadImport(
  scope: Scope,
  entity: ImportEntity,
  file: { name: string; bytes: Uint8Array },
): Promise<DataImport> {
  assertCanImport(scope, entity)
  if (file.bytes.byteLength > IMPORT_MAX_BYTES) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera el máximo de 10 MB')
  }
  let format: ReturnType<typeof detectFormat>
  let table: Awaited<ReturnType<typeof parseTable>>
  try {
    format = detectFormat(file.bytes)
    table = await parseTable(file.bytes, format)
  } catch (err) {
    fileError(err)
  }
  const fileName = file.name.replace(/[\\/]/g, '_').slice(0, 200) || `archivo.${format}`
  return scope.db.run(async (tx) => {
    const row = await repo.insert(
      tx,
      {
        tenantId: scope.auth.tenant.id,
        entity,
        fileName,
        format,
        fileSize: file.bytes.byteLength,
        totalRows: table.rows.length,
        headers: table.headers.map((h) => h.slice(0, 120)),
        sample: table.rows.slice(0, 5).map((r) => r.cells.map((c) => c.slice(0, 200))),
        mapping: autoMapColumns(entity, table.headers),
        createdBy: scope.auth.userId,
      },
      file.bytes,
    )
    await audit(tx, scope, {
      action: 'import.uploaded',
      entity: 'data_import',
      entityId: row.id,
      diff: { entity, fileName, format, rows: row.totalRows, size: row.fileSize },
    })
    return repo.toDataImport(row, { id: scope.auth.userId, fullName: scope.auth.fullName })
  })
}

export async function getImport(scope: Scope, id: string): Promise<DataImport> {
  const item = await scope.db.read((tx) => repo.findWithCreator(tx, id))
  if (!item) throw errors.notFound(NOT_FOUND)
  return item
}

export async function listImports(
  scope: Scope,
  q: ImportListQuery,
): Promise<Paginated<DataImport>> {
  const { items, total } = await scope.db.read((tx) => repo.list(tx, q))
  return paginated(items, total, q)
}

/** Solo campos conocidos y columnas que existen en el archivo. */
function sanitizeMapping(entity: ImportEntity, mapping: ImportMapping, columns: number) {
  const out: ImportMapping = {}
  for (const f of IMPORT_FIELDS[entity]) {
    const col = mapping[f.key]
    out[f.key] = typeof col === 'number' && col < columns ? col : null
  }
  return out
}

async function loadDraft(tx: Tx, scope: Scope, id: string) {
  const imp = await repo.findById(tx, id, true)
  if (!imp) throw errors.notFound(NOT_FOUND)
  assertCanImport(scope, imp.entity as ImportEntity)
  if (imp.status !== 'uploaded') {
    throw errors.invalidState('Esta importación ya se confirmó o se canceló')
  }
  const bytes = await repo.fileOf(tx, id)
  if (!bytes) throw errors.invalidState('El archivo de esta importación ya no está disponible')
  return { imp, bytes }
}

export async function previewImport(
  deps: Deps,
  scope: Scope,
  id: string,
  input: { mapping: ImportMapping },
): Promise<ImportPreview> {
  return scope.db.run(async (tx) => {
    const { imp, bytes } = await loadDraft(tx, scope, id)
    const entity = imp.entity as ImportEntity
    const mapping = sanitizeMapping(entity, input.mapping, imp.headers.length)
    let table: Awaited<ReturnType<typeof parseTable>>
    try {
      table = await parseTable(bytes, imp.format as 'csv' | 'xlsx')
    } catch (err) {
      fileError(err)
    }
    const missing = missingRequired(entity, mapping)
    const built = buildRows(entity, mapping, table.rows)
    const dup = fileDuplicates(entity, built)
    const planned = await planRows(
      tx,
      { tenantId: scope.auth.tenant.id, hashKeys: contactHashKeys(deps.env) },
      entity,
      built,
      dup,
    )
    await repo.update(tx, id, { mapping })
    const rejected = planned.filter((p) => p.kind === 'reject')
    const allErrors = rejected.flatMap((p) => (p.kind === 'reject' ? p.errors : []))
    return {
      totalRows: table.rows.length,
      validRows: planned.length - rejected.length,
      invalidRows: rejected.length,
      duplicatesInFile: dup.size,
      existing: planned.filter((p) => p.kind === 'existing').length,
      excluded: allErrors.filter((e) => EXCLUSION_MESSAGES.has(e.message)).length,
      missingRequired: missing,
      errors: allErrors.slice(0, IMPORT_PREVIEW_MAX_ERRORS),
      errorsTruncated: allErrors.length > IMPORT_PREVIEW_MAX_ERRORS,
    }
  })
}

/** Libera la inmobiliaria de una importación "en curso" que lleva horas sin avanzar. */
async function releaseStale(tx: Tx, tenantId: string) {
  await tx
    .update(dataImports)
    .set({
      status: 'failed',
      error: 'La importación se detuvo sin terminar. Lo ya importado se conserva.',
      finishedAt: new Date(),
    })
    .where(
      and(
        eq(dataImports.tenantId, tenantId),
        inArray(dataImports.status, [...IMPORT_ACTIVE_STATUSES]),
        lt(dataImports.updatedAt, new Date(Date.now() - STALE_MS)),
      ),
    )
}

const IN_PROGRESS = 'Ya hay una importación en curso en tu inmobiliaria. Espera a que termine.'

export async function confirmImport(
  scope: Scope,
  id: string,
  input: ImportConfirmInput,
): Promise<DataImport> {
  try {
    return await scope.db.run(async (tx) => {
      const { imp } = await loadDraft(tx, scope, id)
      const entity = imp.entity as ImportEntity
      const isLeads = entity === 'leads'
      if (isLeads && input.dataAuthorization !== true) {
        throw errors.validation(LEAD_DATA_AUTHORIZATION_MESSAGE, [
          { path: ['dataAuthorization'], message: LEAD_DATA_AUTHORIZATION_MESSAGE },
        ])
      }
      const mapping = sanitizeMapping(entity, input.mapping, imp.headers.length)
      const missing = missingRequired(entity, mapping)
      if (missing.length > 0) {
        throw errors.validation(`Asigna una columna a: ${missing.join(', ')}`)
      }
      await releaseStale(tx, scope.auth.tenant.id)
      const ip = isIP(scope.clientIp) ? scope.clientIp : null
      const updated = await repo.update(tx, id, {
        status: 'queued',
        mapping,
        duplicateMode: input.duplicateMode,
        ...(isLeads
          ? {
              consentVersion: CONSENT_TEXTS.manual_entry.version,
              declaredBy: scope.auth.userId,
              declaredAt: new Date(),
              declaredIp: ip,
            }
          : {}),
      })
      if (!updated) throw errors.notFound(NOT_FOUND)
      await audit(tx, scope, {
        action: 'import.confirmed',
        entity: 'data_import',
        entityId: id,
        diff: {
          entity,
          rows: imp.totalRows,
          duplicateMode: input.duplicateMode,
          ...(isLeads ? { declaration: CONSENT_TEXTS.manual_entry.version } : {}),
        },
      })
      // El trabajo se encola por outbox: si esta transacción se confirma, se procesa seguro.
      await emitDomainEvent(tx, scope.auth.tenant.id, 'import.requested', { importId: id })
      const item = await repo.findWithCreator(tx, id)
      if (!item) throw errors.notFound(NOT_FOUND)
      return item
    })
  } catch (err) {
    if (pgErrorOf(err)?.code === PG.uniqueViolation) throw errors.conflict(IN_PROGRESS)
    throw err
  }
}

export async function cancelImport(scope: Scope, id: string): Promise<DataImport> {
  return scope.db.run(async (tx) => {
    const imp = await repo.findById(tx, id, true)
    if (!imp) throw errors.notFound(NOT_FOUND)
    assertCanImport(scope, imp.entity as ImportEntity)
    if (imp.status === 'uploaded' || imp.status === 'queued') {
      await repo.update(tx, id, { status: 'cancelled', finishedAt: new Date(), sample: [] })
      await repo.deleteFile(tx, id)
    } else if (imp.status === 'processing') {
      await repo.update(tx, id, { cancelRequested: true })
    } else {
      throw errors.invalidState('La importación ya terminó')
    }
    await audit(tx, scope, {
      action: 'import.cancelled',
      entity: 'data_import',
      entityId: id,
      diff: { entity: imp.entity, status: imp.status, processedRows: imp.processedRows },
    })
    const item = await repo.findWithCreator(tx, id)
    if (!item) throw errors.notFound(NOT_FOUND)
    return item
  })
}
