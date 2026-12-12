import { createHash } from 'node:crypto'
import type {
  ExternalSyncEntity,
  ExternalSyncProvider,
  ExternalSyncStatus,
} from '@inmobiliaria/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { type ExternalSyncMeta, externalSyncRefs } from '../../db/schema'

/*
 * Enlaces externos (`external_sync_refs`). Los escribe SOLO el trabajo de sincronización, como
 * sistema y siempre filtrando por tenant (la tabla es de solo lectura para el panel).
 */

export type RefRow = typeof externalSyncRefs.$inferSelect
type Deps = Pick<AppDeps, 'data'>

export interface RefKey {
  tenantId: string
  entity: ExternalSyncEntity
  entityId: string
  provider: ExternalSyncProvider
}

const whereKey = (k: RefKey) =>
  and(
    eq(externalSyncRefs.tenantId, k.tenantId),
    eq(externalSyncRefs.entity, k.entity),
    eq(externalSyncRefs.entityId, k.entityId),
    eq(externalSyncRefs.provider, k.provider),
  )

export async function getRef(deps: Deps, k: RefKey): Promise<RefRow | null> {
  const [row] = await deps.data.withSystem(
    (tx) => tx.select().from(externalSyncRefs).where(whereKey(k)).limit(1),
    { readOnly: true },
  )
  return row ?? null
}

export interface RefPatch {
  status: ExternalSyncStatus
  externalId?: string | null
  externalUrl?: string | null
  lastError?: string | null
  contentHash?: string | null
  meta?: ExternalSyncMeta
  synced?: boolean
}

/** Crea o actualiza el enlace. `synced: true` fija `synced_at` = ahora. */
export async function saveRef(deps: Deps, k: RefKey, patch: RefPatch): Promise<RefRow> {
  const values = {
    status: patch.status,
    ...(patch.externalId !== undefined ? { externalId: patch.externalId } : {}),
    ...(patch.externalUrl !== undefined ? { externalUrl: patch.externalUrl } : {}),
    lastError: patch.lastError === undefined ? null : (patch.lastError?.slice(0, 500) ?? null),
    ...(patch.contentHash !== undefined ? { contentHash: patch.contentHash } : {}),
    ...(patch.meta !== undefined ? { meta: patch.meta } : {}),
    ...(patch.synced ? { syncedAt: sql`now()` } : {}),
  }
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .insert(externalSyncRefs)
      .values({ ...k, ...values })
      .onConflictDoUpdate({
        target: [
          externalSyncRefs.tenantId,
          externalSyncRefs.entity,
          externalSyncRefs.entityId,
          externalSyncRefs.provider,
        ],
        set: values,
      })
      .returning(),
  )
  if (!row) throw new Error('external_sync_refs: no se pudo guardar')
  return row
}

/**
 * "Sincronizar ahora": el enlace que ya existe pasa a pendiente (el panel lo ve al instante).
 * No crea filas: sin enlace, la propiedad nunca se envió y así lo sigue diciendo el panel.
 */
export async function markPending(deps: Deps, k: RefKey): Promise<void> {
  await deps.data.withSystem((tx) =>
    tx.update(externalSyncRefs).set({ status: 'pending', lastError: null }).where(whereKey(k)),
  )
}

/** Quita el enlace de algo que nunca llegó al proveedor (p. ej. error y luego desactivada). */
export async function dropRef(deps: Deps, k: RefKey): Promise<void> {
  await deps.data.withSystem((tx) => tx.delete(externalSyncRefs).where(whereKey(k)))
}

/** Huella estable de lo que se envía (no se reenvía si no cambió). */
export function contentHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
