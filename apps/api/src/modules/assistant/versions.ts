import {
  ASSISTANT_SCHEMA_VERSION,
  type AssistantPublishInput,
  type AssistantRestoreInput,
  type AssistantState,
  type AssistantVersionDetail,
  type AssistantVersionSummary,
  assistantChangedPaths,
  assistantDiff,
  type Paginated,
  type PaginationQuery,
  paginated,
} from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { reindexOnChunkChange } from '../documents/rag'
import * as repo from './repo'
import { saveDraft, validateConfig } from './service'
import { assertRevision, buildState, lockedConfig, readConfig, toSummary } from './state'

/*
 * Versiones del asistente: publicar el borrador, listar, ver (con diferencias) y volver a una
 * versión. Las versiones son inmutables: volver atrás = una versión NUEVA copia de la elegida
 * (historial lineal, nada se reescribe). Publicar se ve en el SIGUIENTE turno del bot (el
 * pipeline lee el puntero en cada turno; `runtime.ts`) y emite `assistant.published` por outbox.
 */

/** Inserta la versión N+1, mueve el puntero y deja el borrador igual a lo publicado. */
async function publishVersion(
  tx: Tx,
  scope: Scope,
  row: repo.ConfigRow,
  v: { config: Record<string, unknown>; schemaVersion: number; note: string } & (
    | { source: 'publish' }
    | { source: 'restore'; restoredFrom: repo.VersionRow }
  ),
): Promise<AssistantState> {
  const tenantId = scope.auth.tenant.id
  const previous = row.publishedVersionId
    ? await repo.findVersion(tx, tenantId, row.publishedVersionId)
    : null
  const number = await repo.nextVersionNumber(tx, tenantId)
  const version = await repo.insertVersion(tx, {
    tenantId,
    number,
    schemaVersion: v.schemaVersion,
    config: v.config,
    note: v.note,
    source: v.source,
    restoredFromId: v.source === 'restore' ? v.restoredFrom.id : null,
    createdBy: scope.auth.userId,
  })
  const updated = await repo.updateConfig(tx, tenantId, {
    publishedVersionId: version.id,
    draft: v.config,
    draftBaseVersionId: version.id,
    draftRevision: row.draftRevision + 1,
    draftUpdatedBy: scope.auth.userId,
    draftUpdatedAt: new Date(),
  })
  const before = readConfig(previous?.config ?? {}).config
  // cambiar el troceado de los documentos los reprocesa (en esta misma transacción).
  const reindexed = await reindexOnChunkChange(
    tx,
    tenantId,
    before.nodes.knowledge,
    readConfig(v.config).config.nodes.knowledge,
  )
  await audit(tx, scope, {
    action: v.source === 'restore' ? 'assistant.restored' : 'assistant.published',
    entity: 'assistant',
    entityId: version.id,
    diff: {
      number,
      paths: assistantChangedPaths(before, readConfig(v.config).config),
      ...(reindexed ? { reindexedDocuments: reindexed } : {}),
      ...(v.source === 'restore' ? { restoredFromNumber: v.restoredFrom.number } : {}),
    },
  })
  await emitDomainEvent(tx, tenantId, 'assistant.published', {
    versionId: version.id,
    number,
    source: v.source,
  })
  return buildState(tx, scope, updated)
}

export async function publish(scope: Scope, input: AssistantPublishInput): Promise<AssistantState> {
  return scope.db.run(async (tx) => {
    const row = await lockedConfig(tx, scope)
    assertRevision(row, input.expectedRevision)
    const draft = validateConfig(readConfig(row.draft).config)
    const published = row.publishedVersionId
      ? await repo.findVersion(tx, scope.auth.tenant.id, row.publishedVersionId)
      : null
    if (
      published &&
      assistantChangedPaths(readConfig(published.config).config, draft).length === 0
    ) {
      throw errors.invalidState('No hay cambios para publicar')
    }
    return publishVersion(tx, scope, row, {
      config: draft,
      schemaVersion: ASSISTANT_SCHEMA_VERSION,
      note: input.note,
      source: 'publish',
    })
  })
}

export async function restore(
  scope: Scope,
  id: string,
  input: AssistantRestoreInput,
): Promise<AssistantState> {
  return scope.db.run(async (tx) => {
    const row = await lockedConfig(tx, scope)
    const target = await repo.findVersion(tx, scope.auth.tenant.id, id)
    if (!target) throw errors.notFound('Versión')
    assertRevision(row, input.expectedRevision)
    if (input.mode === 'draft') {
      // "Llevar al borrador": se edita desde ahí; el diff sigue siendo contra la publicada.
      return saveDraft(tx, scope, row, readConfig(target.config).config, {
        action: 'assistant.draft_saved',
        detail: { restoredFromNumber: target.number },
      })
    }
    if (target.id === row.publishedVersionId) {
      throw errors.invalidState('Esa versión ya es la publicada')
    }
    return publishVersion(tx, scope, row, {
      config: target.config,
      schemaVersion: target.schemaVersion,
      note: input.note ?? '',
      source: 'restore',
      restoredFrom: target,
    })
  })
}

async function summaries(
  tx: Tx,
  scope: Scope,
  rows: repo.VersionRow[],
): Promise<AssistantVersionSummary[]> {
  const tenantId = scope.auth.tenant.id
  const config = await repo.findConfig(tx, tenantId)
  const names = await repo.userNames(
    tx,
    tenantId,
    rows.map((r) => r.createdBy),
  )
  const numbers = await repo.versionNumbers(
    tx,
    tenantId,
    rows.flatMap((r) => (r.restoredFromId ? [r.restoredFromId] : [])),
  )
  return rows.map((r) => toSummary(r, names, numbers, config?.publishedVersionId ?? null))
}

export async function listVersions(
  scope: Scope,
  q: PaginationQuery,
): Promise<Paginated<AssistantVersionSummary>> {
  return scope.db.read(async (tx) => {
    const { rows, total } = await repo.listVersions(tx, scope.auth.tenant.id, q)
    return paginated(await summaries(tx, scope, rows), total, q)
  })
}

/** Una versión con su configuración y el diff contra `against` (o contra la anterior). */
export async function getVersion(
  scope: Scope,
  id: string,
  against: string | undefined,
): Promise<AssistantVersionDetail> {
  return scope.db.read(async (tx) => {
    const tenantId = scope.auth.tenant.id
    const version = await repo.findVersion(tx, tenantId, id)
    if (!version) throw errors.notFound('Versión')
    const other = against
      ? await repo.findVersion(tx, tenantId, against)
      : await repo.findPreviousVersion(tx, tenantId, version.number)
    if (against && !other) throw errors.notFound('Versión')
    const [summary] = await summaries(tx, scope, [version])
    if (!summary) throw errors.notFound('Versión')
    const config = readConfig(version.config).config
    return {
      ...summary,
      config,
      against: other ? { id: other.id, number: other.number } : null,
      diff: other ? assistantDiff(readConfig(other.config).config, config) : [],
    }
  })
}
