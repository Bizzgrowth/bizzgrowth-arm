import { DOCUMENT_STATUSES } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uuid,
  vector,
} from 'drizzle-orm/pg-core'
import { createdAt, id, inList, timestamps } from './common'
import { tenants } from './tenants'

/** Documentos de conocimiento (RAG) del bot. */
export const documents = pgTable(
  'documents',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    fileUrl: text('file_url').notNull(),
    fileSize: bigint('file_size', { mode: 'number' }),
    mimeType: text('mime_type'),
    status: text('status').notNull().default('pending'),
    chunkCount: integer('chunk_count'),
    errorMessage: text('error_message'),
    /** el Empleado IA puede usar el documento (apagarlo es inmediato; no reprocesa). */
    visibleToBot: boolean('visible_to_bot').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    check('documents_status_check', inList('status', DOCUMENT_STATUSES)),
    index('idx_documents_tenant_id').on(t.tenantId),
  ],
)

/**
 * Fragmentos con embedding (1536 dimensiones) e índice HNSW por distancia coseno, y índice
 * GIN de texto completo en español para la búsqueda híbrida.
 */
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: id(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }),
    createdAt: createdAt(),
  },
  (t) => [
    index('idx_document_chunks_document_id').on(t.documentId),
    index('idx_document_chunks_tenant_id').on(t.tenantId),
    index('idx_document_chunks_embedding')
      .using('hnsw', t.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 }),
    // búsqueda HÍBRIDA (texto completo en español; misma expresión que knowledge-search.ts).
    index('idx_document_chunks_fts').using(
      'gin',
      sql`to_tsvector('spanish'::regconfig, ${t.content})`,
    ),
    check('document_chunks_chunk_index_check', sql`chunk_index >= 0`),
  ],
)
