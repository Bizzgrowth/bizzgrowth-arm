import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, uuidSchema } from './common'
import { DOCUMENT_STATUSES } from './enums'

/*
 * Documentos de conocimiento (RAG) del bot.
 *   GET    /v1/documents                → Paginated<Document>
 *   GET    /v1/documents/:id            → Document
 *   POST   /v1/documents                multipart `file` (PDF, TXT o MD ≤ 10 MB) → 201 Document
 *          (documents:write; queda `pending` y un job lo trocea + genera embeddings vía `ai`)
 *   POST   /v1/documents/:id/reprocess  → Document (vuelve a `pending`)
 *   PATCH  /v1/documents/:id            { visibleToBot } → Document (inmediato, sin reprocesar)
 *   DELETE /v1/documents/:id            → Deleted (borra el archivo y sus fragmentos)
 * Cambios de estado en tiempo real: `document.updated` (realtime.ts).
 */

export const documentStatusSchema = z.enum(DOCUMENT_STATUSES)

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'text/plain', 'text/markdown'] as const

export const documentSchema = z.object({
  id: uuidSchema,
  filename: z.string(),
  fileUrl: z.string(),
  fileSize: z.number().int().nonnegative().nullable(),
  mimeType: z.string().nullable(),
  status: documentStatusSchema,
  chunkCount: z.number().int().nonnegative().nullable(),
  errorMessage: z.string().nullable(),
  /**
   * el Empleado IA puede usar este documento en sus respuestas. Apagado, queda guardado para
   * el equipo pero su contenido nunca llega al asistente (aplica en el siguiente mensaje).
   */
  visibleToBot: z.boolean(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Document = z.infer<typeof documentSchema>

export const documentUpdateSchema = z.object({ visibleToBot: z.boolean() }).strict()
export type DocumentUpdate = z.infer<typeof documentUpdateSchema>

export const documentListQuerySchema = paginationQuerySchema.extend({
  status: documentStatusSchema.optional(),
})
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>
