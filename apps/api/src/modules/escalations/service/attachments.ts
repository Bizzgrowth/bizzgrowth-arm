import { randomUUID } from 'node:crypto'
import {
  type Deleted,
  ESCALATION_ATTACHMENT_MAX_BYTES,
  ESCALATION_ATTACHMENT_MIME_TYPES,
  type EscalationAttachment,
} from '@inmobiliaria/contracts'
import { EXT_BY_MIME, matchesSignature } from '../../../integrations/storage'
import { audit } from '../../../lib/audit'
import { AppError, errors } from '../../../lib/errors'
import { safeStoredImage } from '../../../lib/image-safety'
import type { Scope } from '../../../lib/scope'
import { toAttachment } from '../mappers'
import * as repo from '../repo'
import { type EscalationsDeps, emitUpdated, historyEntry, NOT_FOUND } from './helpers'

// --- Adjuntos (E-1) ---

export async function listAttachments(
  scope: Scope,
  id: string,
): Promise<{ items: EscalationAttachment[] }> {
  return scope.db.read(async (tx) => {
    if (!(await repo.findById(tx, id))) throw errors.notFound(NOT_FOUND)
    return { items: (await repo.listAttachments(tx, id)).map(toAttachment) }
  })
}

const MIMES = ESCALATION_ATTACHMENT_MIME_TYPES as readonly string[]

/**
 * Valida tipo declarado + firma real + tamaño y devuelve los bytes y el MIME normalizado. Las
 * fotos se guardan sin metadatos ni contenido oculto (`lib/image-safety.ts`).
 */
async function readValidFile(file: File): Promise<{ bytes: Uint8Array; mime: string }> {
  const mime = file.type.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!MIMES.includes(mime)) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Tipo de archivo no permitido. Usa JPG, PNG, WEBP o PDF',
    )
  }
  if (file.size === 0) throw errors.validation('El archivo está vacío')
  if (file.size > ESCALATION_ATTACHMENT_MAX_BYTES) {
    throw new AppError(
      413,
      'PAYLOAD_TOO_LARGE',
      `El archivo supera ${ESCALATION_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB`,
    )
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!matchesSignature(bytes, mime)) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'El contenido del archivo no coincide con su tipo',
    )
  }
  return { bytes: mime.startsWith('image/') ? safeStoredImage(bytes, mime) : bytes, mime }
}

export async function uploadAttachment(
  deps: EscalationsDeps,
  scope: Scope,
  id: string,
  file: File,
): Promise<EscalationAttachment> {
  const tenantId = scope.auth.tenant.id
  const exists = await scope.db.read((tx) => repo.findById(tx, id))
  if (!exists) throw errors.notFound(NOT_FOUND)
  const { bytes, mime } = await readValidFile(file)
  const key = `${tenantId}/escalations/${randomUUID()}.${EXT_BY_MIME[mime] ?? 'bin'}`
  const stored = await deps.storage.put(key, bytes, mime)
  try {
    return await scope.db.run(async (tx) => {
      const row = await repo.findById(tx, id, true)
      if (!row) throw errors.notFound(NOT_FOUND)
      const att = await repo.insertAttachment(tx, {
        tenantId,
        escalationId: id,
        fileUrl: stored.url,
        mimeType: mime,
        sizeBytes: stored.size,
        uploadedBy: scope.auth.userId,
      })
      const updated = await repo.update(tx, id, {}, [
        historyEntry(scope, 'attachment_added', {
          changes: { attachmentId: att.id, mimeType: mime, sizeBytes: stored.size },
        }),
      ])
      await audit(tx, scope, {
        action: 'escalation.attachment_added',
        entity: 'escalation',
        entityId: id,
        diff: { attachmentId: att.id, mimeType: mime, sizeBytes: stored.size },
      })
      if (updated) await emitUpdated(tx, scope, updated)
      return toAttachment(att)
    })
  } catch (err) {
    await deps.storage.delete(stored.key).catch(() => undefined)
    throw err
  }
}

export async function deleteAttachment(
  deps: EscalationsDeps,
  scope: Scope,
  id: string,
  attachmentId: string,
): Promise<Deleted> {
  const tenantId = scope.auth.tenant.id
  const url = await scope.db.run(async (tx) => {
    const esc = await repo.findById(tx, id, true)
    if (!esc) throw errors.notFound(NOT_FOUND)
    const att = await repo.deleteAttachment(tx, id, attachmentId)
    if (!att) throw errors.notFound('Adjunto')
    const updated = await repo.update(tx, id, {}, [
      historyEntry(scope, 'attachment_removed', { changes: { attachmentId } }),
    ])
    await audit(tx, scope, {
      action: 'escalation.attachment_removed',
      entity: 'escalation',
      entityId: id,
      diff: { attachmentId },
    })
    if (updated) await emitUpdated(tx, scope, updated)
    return (await repo.attachmentUrlInUse(tx, att.fileUrl)) ? null : att.fileUrl
  })
  // Solo archivos del propio tenant (los del seed/placeholder no se tocan).
  const key = url ? deps.storage.keyFromUrl(url) : null
  if (key?.startsWith(`${tenantId}/`)) {
    await deps.storage.delete(key).catch((err: unknown) => {
      scope.log.warn({ err, key }, 'no se pudo borrar el adjunto del almacenamiento')
    })
  }
  return { id: attachmentId, deleted: true }
}
