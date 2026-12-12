import {
  type AssistantConfig,
  type AssistantConfigNotice,
  type AssistantState,
  type AssistantVersionSource,
  type AssistantVersionSummary,
  assistantChangedNodes,
  assistantLegacySeedDoc,
  defaultAssistantConfig,
  parseAssistantConfig,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import * as repo from './repo'

/*
 * Estado del módulo (borrador + publicada) y piezas comunes de los servicios del asistente.
 * La primera visita SIEMBRA la v1 publicada desde la configuración anterior con el mismo
 * documento que la migración 0282 (`schema_version: 0`; la conversión vive en contracts).
 */

export const SEED_NOTE =
  'Configuración inicial (traída de la configuración anterior del Empleado IA)'

/** Lee un documento guardado (cualquier versión del esquema) sin romper. */
export function readConfig(raw: unknown): {
  config: AssistantConfig
  notices: AssistantConfigNotice[]
} {
  return parseAssistantConfig(raw)
}

/**
 * Fila del asistente del tenant de la sesión, BLOQUEADA para escribir. Si no existe, siembra la
 * v1 publicada (idempotente: con dos visitas a la vez, la segunda espera y lee la de la primera).
 */
export async function lockedConfig(tx: Tx, scope: Scope): Promise<repo.ConfigRow> {
  const tenantId = scope.auth.tenant.id
  const found = await repo.findConfig(tx, tenantId, { forUpdate: true })
  if (found) return found
  const doc = assistantLegacySeedDoc(await repo.legacyData(tx, tenantId))
  const created = await repo.insertConfigIfMissing(tx, { tenantId, draft: doc, draftRevision: 0 })
  if (created) {
    const v1 = await repo.insertVersion(tx, {
      tenantId,
      number: 1,
      schemaVersion: 0,
      config: doc,
      note: SEED_NOTE,
      source: 'seed',
      createdBy: null,
    })
    await repo.updateConfig(tx, tenantId, { publishedVersionId: v1.id, draftBaseVersionId: v1.id })
  }
  const row = await repo.findConfig(tx, tenantId, { forUpdate: true })
  if (!row) throw new Error('assistant_configs: no se pudo sembrar la configuración')
  return row
}

/** 409 si otra persona guardó antes (la revisión que trae el panel ya no es la vigente). */
export function assertRevision(row: repo.ConfigRow, expected: number): void {
  if (row.draftRevision !== expected) {
    throw errors.conflict('Otra persona guardó cambios en el Empleado IA; recarga para verlos', {
      reason: 'DRAFT_CONFLICT',
      currentRevision: row.draftRevision,
    })
  }
}

export function toSummary(
  v: repo.VersionRow,
  names: Map<string, string>,
  numbers: Map<string, number>,
  publishedId: string | null,
): AssistantVersionSummary {
  return {
    id: v.id,
    number: v.number,
    note: v.note,
    source: v.source as AssistantVersionSource,
    restoredFromId: v.restoredFromId,
    restoredFromNumber: v.restoredFromId ? (numbers.get(v.restoredFromId) ?? null) : null,
    createdBy: v.createdBy ? { id: v.createdBy, fullName: names.get(v.createdBy) ?? '' } : null,
    createdAt: v.createdAt.toISOString(),
    isPublished: v.id === publishedId,
  }
}

/** Estado completo para el panel (borrador, publicada, nodos con cambios y avisos). */
export async function buildState(
  tx: Tx,
  scope: Scope,
  row: repo.ConfigRow,
): Promise<AssistantState> {
  const tenantId = scope.auth.tenant.id
  const published = row.publishedVersionId
    ? await repo.findVersion(tx, tenantId, row.publishedVersionId)
    : null
  const names = await repo.userNames(tx, tenantId, [
    row.draftUpdatedBy,
    published?.createdBy ?? null,
  ])
  const numbers = await repo.versionNumbers(
    tx,
    tenantId,
    published?.restoredFromId ? [published.restoredFromId] : [],
  )
  const draft = readConfig(row.draft)
  const base = published ? readConfig(published.config).config : defaultAssistantConfig()
  return {
    draft: draft.config,
    draftRevision: row.draftRevision,
    draftBaseVersionId: row.draftBaseVersionId,
    draftUpdatedAt: row.draftUpdatedAt?.toISOString() ?? null,
    draftUpdatedBy: row.draftUpdatedBy
      ? { id: row.draftUpdatedBy, fullName: names.get(row.draftUpdatedBy) ?? '' }
      : null,
    published: published ? toSummary(published, names, numbers, published.id) : null,
    changedNodes: assistantChangedNodes(base, draft.config),
    notices: draft.notices,
  }
}
