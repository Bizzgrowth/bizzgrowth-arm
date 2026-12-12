import { ASSISTANT_CONFIG_MAX_BYTES, ASSISTANT_VERSION_SOURCES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { tenants, users } from './tenants'

/*
 * ASISTENTE CONFIGURABLE (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §4).
 * `assistant_config_versions`: versiones INMUTABLES (sin UPDATE ni DELETE, ni para el sistema;
 * solo la cascada al borrar el tenant), numeradas 1, 2, 3… por inmobiliaria, con nota obligatoria.
 * `assistant_configs`: una fila por inmobiliaria con el BORRADOR (revisión para no pisar cambios
 * ajenos) y el puntero a la versión publicada. RLS solo admin; el pipeline (rol `agent`) lee SOLO
 * la publicada con `assistant_runtime_config()` (migración 0281).
 */
export const assistantConfigVersions = pgTable(
  'assistant_config_versions',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    /** Versión del esquema Zod con que se guardó (0 = siembra desde la configuración anterior). */
    schemaVersion: smallint('schema_version').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    note: text('note').notNull(),
    source: text('source').notNull(),
    /** Versión copiada (solo `source = restore`). */
    restoredFromId: uuid('restored_from_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('assistant_config_versions_tenant_number_key').on(t.tenantId, t.number),
    // Destino de las FK compuestas (misma inmobiliaria): puntero publicado y versión restaurada.
    unique('assistant_config_versions_tenant_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'assistant_config_versions_restored_from_fk',
      columns: [t.tenantId, t.restoredFromId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('assistant_config_versions_number_check', sql`number >= 1`),
    check('assistant_config_versions_schema_version_check', sql`schema_version >= 0`),
    check('assistant_config_versions_source_check', inList('source', ASSISTANT_VERSION_SOURCES)),
    check('assistant_config_versions_note_check', sql`char_length(btrim(note)) BETWEEN 3 AND 300`),
    check(
      'assistant_config_versions_restore_check',
      sql`(source = 'restore') = (restored_from_id IS NOT NULL)`,
    ),
    check(
      'assistant_config_versions_config_check',
      sql.raw(
        `jsonb_typeof(config) = 'object' AND pg_column_size(config) <= ${ASSISTANT_CONFIG_MAX_BYTES}`,
      ),
    ),
  ],
)

export const assistantConfigs = pgTable(
  'assistant_configs',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Nulo = aún no hay versión publicada (el pipeline usa los valores por defecto). */
    publishedVersionId: uuid('published_version_id'),
    draft: jsonb('draft').$type<Record<string, unknown>>().notNull(),
    /** Concurrencia optimista: cada guardado suma 1 (dos administradores no se pisan). */
    draftRevision: integer('draft_revision').notNull().default(0),
    /** Versión desde la que se editó el borrador (para "Ver cambios"). */
    draftBaseVersionId: uuid('draft_base_version_id'),
    draftUpdatedBy: uuid('draft_updated_by').references(() => users.id, { onDelete: 'set null' }),
    draftUpdatedAt: timestamp('draft_updated_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'assistant_configs_published_version_fk',
      columns: [t.tenantId, t.publishedVersionId],
      foreignColumns: [assistantConfigVersions.tenantId, assistantConfigVersions.id],
    }),
    foreignKey({
      name: 'assistant_configs_draft_base_version_fk',
      columns: [t.tenantId, t.draftBaseVersionId],
      foreignColumns: [assistantConfigVersions.tenantId, assistantConfigVersions.id],
    }),
    check('assistant_configs_draft_revision_check', sql`draft_revision >= 0`),
    check(
      'assistant_configs_draft_check',
      sql.raw(
        `jsonb_typeof(draft) = 'object' AND pg_column_size(draft) <= ${ASSISTANT_CONFIG_MAX_BYTES}`,
      ),
    ),
  ],
)
