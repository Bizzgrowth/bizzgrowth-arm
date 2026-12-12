import {
  IMPORT_DUPLICATE_MODES,
  IMPORT_ENTITIES,
  IMPORT_FORMATS,
  IMPORT_STATUSES,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  customType,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { tenants, users } from './tenants'

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
})

/**
 * IMPORTACIONES MASIVAS (CSV/Excel) de propiedades, propietarios y leads. Una fila por
 * archivo subido: mapeo de columnas, progreso por lotes (`processed_rows`, la escribe el trabajo
 * en la MISMA transacción que cada lote: exactamente una vez), conteos del resultado y, para
 * leads, la declaración de autorización (Ley 1581: quién, cuándo, desde qué IP y qué versión del
 * texto). Como mucho UNA importación en curso por inmobiliaria (índice único parcial).
 */
export const dataImports = pgTable(
  'data_imports',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    entity: text('entity').notNull(),
    status: text('status').notNull().default('uploaded'),
    fileName: text('file_name').notNull(),
    format: text('format').notNull(),
    fileSize: integer('file_size').notNull(),
    totalRows: integer('total_rows').notNull(),
    /** Encabezados del archivo (sin datos personales). */
    headers: jsonb('headers').$type<string[]>().notNull().default([]),
    /** Hasta 5 filas de muestra: se vacía al borrar el archivo. */
    sample: jsonb('sample').$type<string[][]>().notNull().default([]),
    mapping: jsonb('mapping').$type<Record<string, number | null>>().notNull().default({}),
    duplicateMode: text('duplicate_mode').notNull().default('skip'),
    processedRows: integer('processed_rows').notNull().default(0),
    createdCount: integer('created_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    skippedCount: integer('skipped_count').notNull().default(0),
    rejectedCount: integer('rejected_count').notNull().default(0),
    cancelRequested: boolean('cancel_requested').notNull().default(false),
    /** Mensaje genérico en español (nunca detalles internos). */
    error: text('error'),
    /** Leads: declaración de autorización (`panel-registro/N`) de quien confirmó. */
    consentVersion: text('consent_version'),
    declaredBy: uuid('declared_by'),
    declaredAt: timestamp('declared_at', { withTimezone: true }),
    declaredIp: inet('declared_ip'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check('data_imports_entity_check', inList('entity', IMPORT_ENTITIES)),
    check('data_imports_status_check', inList('status', IMPORT_STATUSES)),
    check('data_imports_format_check', inList('format', IMPORT_FORMATS)),
    check('data_imports_duplicate_mode_check', inList('duplicate_mode', IMPORT_DUPLICATE_MODES)),
    check(
      'data_imports_counts_check',
      sql`processed_rows >= 0 AND processed_rows <= total_rows AND created_count >= 0 AND updated_count >= 0 AND skipped_count >= 0 AND rejected_count >= 0`,
    ),
    uniqueIndex('idx_data_imports_one_active')
      .on(t.tenantId)
      .where(sql`status IN ('queued', 'processing')`),
    index('idx_data_imports_tenant_created').on(t.tenantId, t.createdAt.desc()),
    index('idx_data_imports_status_updated').on(t.status, t.updatedAt),
  ],
)

/**
 * el ARCHIVO ORIGINAL, aparte (no se lee al listar) y solo mientras hace falta: se borra
 * al terminar, fallar o cancelar la importación; los borradores abandonados, a las 24 h.
 */
export const dataImportFiles = pgTable('data_import_files', {
  importId: uuid('import_id')
    .primaryKey()
    .references(() => dataImports.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
})

/**
 * FILAS RECHAZADAS de una importación (número de fila, motivo y los valores originales,
 * para el CSV descargable). Se purgan a los 30 días de terminar la importación.
 */
export const dataImportRejections = pgTable(
  'data_import_rejections',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    importId: uuid('import_id')
      .notNull()
      .references(() => dataImports.id, { onDelete: 'cascade' }),
    rowNumber: integer('row_number').notNull(),
    reason: text('reason').notNull(),
    cells: jsonb('cells').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('idx_data_import_rejections_import').on(t.importId, t.rowNumber)],
)
