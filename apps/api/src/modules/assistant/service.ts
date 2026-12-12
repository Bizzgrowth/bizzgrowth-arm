import {
  ASSISTANT_NODE_SCHEMAS,
  type AssistantConfig,
  type AssistantDraftNodePatchInput,
  type AssistantDraftPutInput,
  type AssistantNodeId,
  type AssistantRevisionInput,
  type AssistantState,
  assistantChangedPaths,
  assistantConfigSchema,
  patchSchemaOf,
} from '@inmobiliaria/contracts'
import type { z } from 'zod'
import type { Tx } from '../../db/client'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { zodIssues } from '../../middleware/validate'
import * as repo from './repo'
import { assertRevision, buildState, lockedConfig, readConfig } from './state'

/*
 * Asistente configurable (`/v1/assistant`, `assistant:configure`, solo admin): leer el estado,
 * guardar el borrador (completo o un nodo), descartarlo. Publicar y versiones: `versions.ts`.
 * Cada escritura: fila bloqueada (`FOR UPDATE`) → revisión esperada (409 si otra persona guardó)
 * → validación completa con Zod (reglas entre nodos incluidas) → revisión + 1 → auditoría con
 * las RUTAS cambiadas (nunca el contenido). Todo en la transacción RLS de la petición.
 */

export async function getState(scope: Scope): Promise<AssistantState> {
  // Leer no bloquea; solo la primera visita (sin fila) bloquea para sembrar la v1.
  return scope.db.run(async (tx) => {
    const row = (await repo.findConfig(tx, scope.auth.tenant.id)) ?? (await lockedConfig(tx, scope))
    return buildState(tx, scope, row)
  })
}

/** Valida una configuración completa; los errores llevan la ruta del campo (`nodes.x.y`). */
export function validateConfig(raw: unknown, prefix: (string | number)[] = []): AssistantConfig {
  const parsed = assistantConfigSchema.safeParse(raw)
  if (!parsed.success) {
    throw errors.validation(
      'La configuración del Empleado IA no es válida',
      zodIssues(parsed.error).map((i) => ({ ...i, path: [...prefix, ...i.path] })),
    )
  }
  return parsed.data
}

/** Guarda el borrador (nueva revisión) y audita las rutas cambiadas. */
export async function saveDraft(
  tx: Tx,
  scope: Scope,
  row: repo.ConfigRow,
  next: AssistantConfig,
  opts: { action: string; baseVersionId?: string | null; detail?: Record<string, unknown> },
): Promise<AssistantState> {
  const before = readConfig(row.draft).config
  const updated = await repo.updateConfig(tx, scope.auth.tenant.id, {
    draft: next,
    draftRevision: row.draftRevision + 1,
    draftUpdatedBy: scope.auth.userId,
    draftUpdatedAt: new Date(),
    ...(opts.baseVersionId !== undefined ? { draftBaseVersionId: opts.baseVersionId } : {}),
  })
  await audit(tx, scope, {
    action: opts.action,
    entity: 'assistant',
    entityId: scope.auth.tenant.id,
    diff: {
      revision: updated.draftRevision,
      paths: assistantChangedPaths(before, next),
      ...opts.detail,
    },
  })
  return buildState(tx, scope, updated)
}

export async function putDraft(
  scope: Scope,
  input: AssistantDraftPutInput,
): Promise<AssistantState> {
  const next = validateConfig(input.config, ['config'])
  return scope.db.run(async (tx) => {
    const row = await lockedConfig(tx, scope)
    assertRevision(row, input.expectedRevision)
    return saveDraft(tx, scope, row, next, { action: 'assistant.draft_saved' })
  })
}

export async function patchDraftNode(
  scope: Scope,
  node: AssistantNodeId,
  input: AssistantDraftNodePatchInput,
): Promise<AssistantState> {
  const schema = ASSISTANT_NODE_SCHEMAS[node] as unknown as z.ZodObject
  const allowed = new Set(Object.keys(schema.shape))
  const unknown = Object.keys(input.values).filter((k) => !allowed.has(k))
  if (unknown.length) {
    throw errors.validation(
      'Campo no permitido en este nodo',
      unknown.map((k) => ({ path: ['values', k], message: 'Campo no permitido', code: 'custom' })),
    )
  }
  const patch = patchSchemaOf(schema).safeParse(input.values)
  if (!patch.success) {
    throw errors.validation(
      'Datos del nodo inválidos',
      zodIssues(patch.error).map((i) => ({ ...i, path: ['values', ...i.path] })),
    )
  }
  return scope.db.run(async (tx) => {
    const row = await lockedConfig(tx, scope)
    assertRevision(row, input.expectedRevision)
    const current = readConfig(row.draft).config
    const merged = {
      ...current,
      nodes: { ...current.nodes, [node]: { ...current.nodes[node], ...patch.data } },
    }
    const next = validateConfig(merged)
    return saveDraft(tx, scope, row, next, { action: 'assistant.draft_saved', detail: { node } })
  })
}

/** Descarta el borrador: vuelve a la configuración publicada (o a la por defecto). */
export async function discardDraft(
  scope: Scope,
  input: AssistantRevisionInput,
): Promise<AssistantState> {
  return scope.db.run(async (tx) => {
    const row = await lockedConfig(tx, scope)
    assertRevision(row, input.expectedRevision)
    const published = row.publishedVersionId
      ? await repo.findVersion(tx, scope.auth.tenant.id, row.publishedVersionId)
      : null
    const next = readConfig(published?.config ?? {}).config
    return saveDraft(tx, scope, row, next, {
      action: 'assistant.draft_discarded',
      baseVersionId: published?.id ?? null,
    })
  })
}
