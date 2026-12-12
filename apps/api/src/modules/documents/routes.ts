import { randomUUID } from 'node:crypto'
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  type Document,
  documentListQuerySchema,
  documentUpdateSchema,
  idParamSchema,
  ok,
  paginated,
} from '@inmobiliaria/contracts'
import { count, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { documents } from '../../db/schema'
import { matchesSignature } from '../../integrations/storage'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { AppError, errors } from '../../lib/errors'
import { safeFileName } from '../../lib/file-name'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { publishEvent } from '../../realtime/hub'
import { assertStorageQuota } from '../billing/guard'

/*
 * `/v1/documents` — documentos de conocimiento del bot (RAG). Contrato documents.ts.
 *   GET    /                 lista paginada (cualquier rol)
 *   GET    /:id
 *   POST   /                 multipart `file` (PDF/TXT/MD ≤ 10 MB, firma verificada) → 201 pending
 *                            + evento `document.uploaded` (el worker trocea y genera embeddings)
 *   POST   /:id/reprocess    vuelve a `pending` y re-emite el evento
 *   PATCH  /:id              { visibleToBot }: si el Empleado IA puede usarlo. Inmediato:
 *                            la búsqueda del turno lee la marca en cada mensaje (sin reprocesar)
 *   DELETE /:id              borra archivo + fila (fragmentos en cascada)
 * Escritura: `documents:write` (admin, agent).
 */

type Row = typeof documents.$inferSelect

function toDocument(r: Row): Document {
  return {
    id: r.id,
    filename: r.filename,
    fileUrl: r.fileUrl,
    fileSize: r.fileSize,
    mimeType: r.mimeType,
    status: r.status as Document['status'],
    chunkCount: r.chunkCount,
    errorMessage: r.errorMessage,
    visibleToBot: r.visibleToBot,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
}

function mimeOf(file: File): string | null {
  const declared = file.type.split(';')[0]?.trim().toLowerCase() ?? ''
  if ((DOCUMENT_MIME_TYPES as readonly string[]).includes(declared)) return declared
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'txt') return 'text/plain'
  if (ext === 'md' || ext === 'markdown') return 'text/markdown'
  return null
}

export function documentsRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()

  r.get('/', validate('query', documentListQuerySchema), async (c) => {
    const q = c.req.valid('query')
    const where = q.status ? eq(documents.status, q.status) : undefined
    const { rows, total } = await c.var.db.read(async (tx) => {
      const rows = await tx
        .select()
        .from(documents)
        .where(where)
        .orderBy(desc(documents.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
      const [t] = await tx.select({ n: count() }).from(documents).where(where)
      return { rows, total: t?.n ?? 0 }
    })
    return c.json(ok(paginated(rows.map(toDocument), total, q)))
  })

  r.get('/:id', validate('param', idParamSchema), async (c) => {
    const [row] = await c.var.db.read((tx) =>
      tx
        .select()
        .from(documents)
        .where(eq(documents.id, c.req.valid('param').id)),
    )
    if (!row) throw errors.notFound('Documento')
    return c.json(ok(toDocument(row)))
  })

  r.post('/', bodyLimit(DOCUMENT_MAX_BYTES + 512 * 1024), async (c) => {
    const scope = scopeOf(c)
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) {
      throw errors.validation('Adjunta un archivo en el campo `file`', [
        { path: ['file'], message: 'Archivo requerido' },
      ])
    }
    if (file.size > DOCUMENT_MAX_BYTES)
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'El documento supera 10 MB')
    const mime = mimeOf(file)
    if (!mime) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Solo se aceptan PDF, TXT o MD')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength === 0) throw errors.validation('El archivo está vacío')
    if (!matchesSignature(bytes, mime)) {
      throw new AppError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'El contenido no corresponde al tipo de archivo',
      )
    }
    await assertStorageQuota(deps, scope, bytes.byteLength)
    const tenantId = scope.auth.tenant.id
    const stored = await deps.storage.put(
      `${tenantId}/documents/${randomUUID()}.${EXT[mime]}`,
      bytes,
      mime,
    )
    const row = await scope.db.run(async (tx) => {
      const [created] = await tx
        .insert(documents)
        .values({
          tenantId,
          filename: safeFileName(file.name) ?? `documento.${EXT[mime]}`,
          fileUrl: stored.url,
          fileSize: bytes.byteLength,
          mimeType: mime,
          status: 'pending',
        })
        .returning()
      if (!created) throw new Error('No se pudo registrar el documento')
      await emitDomainEvent(tx, tenantId, 'document.uploaded', { documentId: created.id })
      await publishEvent(tx, tenantId, 'document.updated', { id: created.id, status: 'pending' })
      await audit(tx, scope, {
        action: 'document.uploaded',
        entity: 'document',
        entityId: created.id,
        diff: { filename: created.filename, size: bytes.byteLength },
      })
      return created
    })
    return c.json(ok(toDocument(row)), 201)
  })

  r.post('/:id/reprocess', validate('param', idParamSchema), async (c) => {
    const scope = scopeOf(c)
    const id = c.req.valid('param').id
    const row = await scope.db.run(async (tx) => {
      const [updated] = await tx
        .update(documents)
        .set({ status: 'pending', errorMessage: null })
        .where(eq(documents.id, id))
        .returning()
      if (!updated) throw errors.notFound('Documento')
      await emitDomainEvent(tx, updated.tenantId, 'document.uploaded', { documentId: id })
      await publishEvent(tx, updated.tenantId, 'document.updated', { id, status: 'pending' })
      return updated
    })
    return c.json(ok(toDocument(row)))
  })

  r.patch(
    '/:id',
    validate('param', idParamSchema),
    validate('json', documentUpdateSchema),
    async (c) => {
      const scope = scopeOf(c)
      const id = c.req.valid('param').id
      const { visibleToBot } = c.req.valid('json')
      const row = await scope.db.run(async (tx) => {
        const [updated] = await tx
          .update(documents)
          .set({ visibleToBot })
          .where(eq(documents.id, id))
          .returning()
        if (!updated) throw errors.notFound('Documento')
        await publishEvent(tx, updated.tenantId, 'document.updated', {
          id,
          status: updated.status as Document['status'],
        })
        await audit(tx, scope, {
          action: 'document.visibility_changed',
          entity: 'document',
          entityId: id,
          diff: { filename: updated.filename, visibleToBot },
        })
        return updated
      })
      return c.json(ok(toDocument(row)))
    },
  )

  r.delete('/:id', validate('param', idParamSchema), async (c) => {
    const scope = scopeOf(c)
    const id = c.req.valid('param').id
    const row = await scope.db.run(async (tx) => {
      const [deleted] = await tx.delete(documents).where(eq(documents.id, id)).returning()
      if (!deleted) throw errors.notFound('Documento')
      await audit(tx, scope, {
        action: 'document.deleted',
        entity: 'document',
        entityId: id,
        diff: { filename: deleted.filename },
      })
      return deleted
    })
    const key = deps.storage.keyFromUrl(row.fileUrl)
    if (key) await deps.storage.delete(key).catch(() => {})
    return c.json(ok({ id, deleted: true as const }))
  })

  return r
}
