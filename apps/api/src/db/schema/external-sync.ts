import {
  EXTERNAL_SYNC_ENTITIES,
  EXTERNAL_SYNC_PROVIDERS,
  EXTERNAL_SYNC_STATUSES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, inList, timestamps } from './common'
import { tenants } from './tenants'

/** Datos propios de cada proveedor que el sincronizador necesita recordar (sin secretos). */
export interface ExternalSyncMeta {
  /** Wasi: URLs de nuestras fotos ya subidas (Wasi no documenta cómo borrar ni listar por id). */
  photos?: string[]
}

/**
 * ENLACES EXTERNOS de propiedades y propietarios en Wasi y Notion. Una fila por
 * (tenant, entidad, id, proveedor). `entity_id` SIN FK: la fila sobrevive al borrado de la
 * propiedad o del propietario para poder retirarla/archivarla en el proveedor.
 * `last_error` es un texto propio en español (nunca la respuesta cruda del proveedor ni
 * secretos); `content_hash` = huella de lo último enviado (no se reenvía si no cambió).
 * La escribe el trabajo `external-sync` (sistema); el panel solo la lee (admin).
 */
export const externalSyncRefs = pgTable(
  'external_sync_refs',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    provider: text('provider').notNull(),
    externalId: text('external_id'),
    externalUrl: text('external_url'),
    status: text('status').notNull().default('pending'),
    lastError: text('last_error'),
    contentHash: text('content_hash'),
    meta: jsonb('meta').$type<ExternalSyncMeta>().notNull().default({}),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('external_sync_refs_entity_check', inList('entity', EXTERNAL_SYNC_ENTITIES)),
    check('external_sync_refs_provider_check', inList('provider', EXTERNAL_SYNC_PROVIDERS)),
    check('external_sync_refs_status_check', inList('status', EXTERNAL_SYNC_STATUSES)),
    check(
      'external_sync_refs_last_error_check',
      sql`last_error IS NULL OR char_length(last_error) <= 500`,
    ),
    uniqueIndex('idx_external_sync_refs_entity').on(t.tenantId, t.entity, t.entityId, t.provider),
    index('idx_external_sync_refs_status').on(t.tenantId, t.provider, t.status),
  ],
)
