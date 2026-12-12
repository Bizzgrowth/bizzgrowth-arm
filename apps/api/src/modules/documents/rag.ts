import { and, eq, inArray } from 'drizzle-orm'
import { extractText, getDocumentProxy } from 'unpdf'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { documentChunks, documents } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { emitDomainEvent } from '../../lib/domain-events'
import { publishEvent } from '../../realtime/hub'
import { getPublishedAssistantConfig } from '../assistant/runtime'
import { botCtx } from '../messaging/store'

/*
 * Procesamiento RAG de un documento (evento `document.uploaded`):
 *   archivo (storage) → texto (PDF con `unpdf`; TXT/MD tal cual) → `/chunk` del servicio de IA →
 *   `/embeddings` (lotes de 64, 1536 dims) → `document_chunks` → estado `ready` (o `error`).
 * Reprocesar borra los fragmentos anteriores en la misma transacción.
 * el tamaño y el solape de los fragmentos salen del nodo Conocimiento PUBLICADO
 * (`chunk_chars` / `chunk_overlap`); publicar un cambio de esos dos reprocesa los documentos
 * (`reindexOnChunkChange`, assistant/versions.ts).
 */

export type RagDeps = Pick<AppDeps, 'data' | 'logger' | 'integrations'>

const BATCH = 64

export async function extractDocumentText(data: Uint8Array, mimeType: string): Promise<string> {
  if (mimeType.startsWith('application/pdf')) {
    const pdf = await getDocumentProxy(new Uint8Array(data))
    const { text } = await extractText(pdf, { mergePages: true })
    return (Array.isArray(text) ? text.join('\n') : text).replace(/\s+\n/g, '\n').trim()
  }
  return new TextDecoder('utf-8').decode(data).trim()
}

async function setStatus(
  deps: RagDeps,
  tenantId: string,
  id: string,
  patch: Partial<typeof documents.$inferInsert>,
) {
  await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx.update(documents).set(patch).where(eq(documents.id, id)).returning()
    if (row) {
      await publishEvent(tx, tenantId, 'document.updated', {
        id,
        status: row.status as 'pending' | 'processing' | 'ready' | 'error',
      })
    }
  })
}

/** Troceado del nodo Conocimiento (el solape siempre menor que el fragmento). */
export function chunkOptions(k: { chunk_chars: number; chunk_overlap: number }) {
  return { maxChars: k.chunk_chars, overlap: Math.min(k.chunk_overlap, k.chunk_chars - 1) }
}

/**
 * al PUBLICAR un cambio de `chunk_chars` o `chunk_overlap` los documentos procesados (o con
 * error) vuelven a `pending` y se re-emite `document.uploaded` en la MISMA transacción de la
 * publicación (outbox): el worker los trocea con la configuración nueva. Devuelve cuántos.
 */
export async function reindexOnChunkChange(
  tx: Tx,
  tenantId: string,
  before: { chunk_chars: number; chunk_overlap: number },
  after: { chunk_chars: number; chunk_overlap: number },
): Promise<number> {
  if (before.chunk_chars === after.chunk_chars && before.chunk_overlap === after.chunk_overlap) {
    return 0
  }
  const rows = await tx
    .update(documents)
    .set({ status: 'pending', errorMessage: null })
    .where(and(eq(documents.tenantId, tenantId), inArray(documents.status, ['ready', 'error'])))
    .returning({ id: documents.id })
  for (const r of rows) {
    await emitDomainEvent(tx, tenantId, 'document.uploaded', { documentId: r.id })
    await publishEvent(tx, tenantId, 'document.updated', { id: r.id, status: 'pending' })
  }
  return rows.length
}

export async function processDocument(
  deps: RagDeps,
  tenantId: string,
  documentId: string,
): Promise<void> {
  const [doc] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx.select().from(documents).where(eq(documents.id, documentId)),
  )
  if (!doc || doc.status === 'ready') return
  await setStatus(deps, tenantId, documentId, { status: 'processing', errorMessage: null })
  try {
    // Documento privado del PROPIO tenant (SEC-06: nunca de otro tenant ni una URL interna).
    const file = await deps.integrations.loadMedia(doc.fileUrl, { tenantId, allowPrivate: true })
    if (!file) throw new Error('No se pudo leer el archivo del documento')
    const text = await extractDocumentText(file.data, doc.mimeType ?? file.mimeType)
    if (!text) throw new Error('El documento no tiene texto extraíble (¿PDF escaneado?)')
    const { knowledge } = (await getPublishedAssistantConfig(deps.data, tenantId)).config.nodes
    const chunks = await deps.integrations.ai.chunk(text, chunkOptions(knowledge))
    if (chunks.length === 0) throw new Error('El documento no produjo fragmentos')
    const vectors: number[][] = []
    for (let i = 0; i < chunks.length; i += BATCH) {
      vectors.push(
        ...(await deps.integrations.ai.embeddings(chunks.slice(i, i + BATCH), 'document')),
      )
    }
    if (vectors.length !== chunks.length)
      throw new Error('El servicio de IA devolvió menos vectores que fragmentos')
    await deps.data.withTenant(botCtx(tenantId), async (tx) => {
      await tx.delete(documentChunks).where(eq(documentChunks.documentId, documentId))
      for (let i = 0; i < chunks.length; i += 100) {
        await tx.insert(documentChunks).values(
          chunks.slice(i, i + 100).map((content, j) => ({
            documentId,
            tenantId,
            content,
            chunkIndex: i + j,
            embedding: vectors[i + j] ?? null,
          })),
        )
      }
    })
    await setStatus(deps, tenantId, documentId, {
      status: 'ready',
      chunkCount: chunks.length,
      errorMessage: null,
    })
  } catch (err) {
    const message = errorMessage(err)
    deps.logger.warn({ documentId, error: message }, 'procesamiento RAG falló')
    await setStatus(deps, tenantId, documentId, { status: 'error', errorMessage: message })
  }
}
