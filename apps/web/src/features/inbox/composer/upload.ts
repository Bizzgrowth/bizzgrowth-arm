import { type Message, messageSchema } from '@inmobiliaria/contracts'
import { buildUrl } from '@/lib/api-client'

/*
 * Subida de un adjunto de la Bandeja con PROGRESO real (XMLHttpRequest: `fetch` no informa
 * el avance de la subida). Mismo sobre `{ success, data }` y mismos errores en español que el
 * resto de la API.
 */

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message)
    this.name = 'UploadError'
  }
  /** Fallas que vale la pena reintentar (red, servidor, demasiadas peticiones). */
  get retryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}

export interface AttachmentFields {
  file: File | Blob
  fileName?: string
  caption?: string
  voice?: boolean
  replyToId?: string | null
  durationMs?: number | null
}

export function uploadAttachment(
  conversationId: string,
  fields: AttachmentFields,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Message> {
  const form = new FormData()
  form.append(
    'file',
    fields.file,
    fields.fileName ?? (fields.file instanceof File ? fields.file.name : 'audio'),
  )
  if (fields.caption?.trim()) form.append('caption', fields.caption.trim())
  if (fields.voice) form.append('voice', 'true')
  if (fields.replyToId) form.append('replyToId', fields.replyToId)
  if (fields.durationMs) form.append('durationMs', String(Math.round(fields.durationMs)))
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', buildUrl(`/v1/conversations/${conversationId}/attachments`))
    xhr.withCredentials = true
    xhr.setRequestHeader('Accept', 'application/json')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(1, e.loaded / e.total))
    }
    xhr.onerror = () =>
      reject(new UploadError('Sin conexión: revisa tu internet', 0, 'NETWORK_ERROR'))
    xhr.onabort = () => reject(new UploadError('Envío cancelado', 0, 'ABORTED'))
    xhr.onload = () => {
      let json: unknown = null
      try {
        json = JSON.parse(xhr.responseText)
      } catch {
        json = null
      }
      const body = json as {
        success?: boolean
        data?: unknown
        error?: { code?: string; message?: string }
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.success) {
        const parsed = messageSchema.safeParse(body.data)
        if (parsed.success) resolve(parsed.data)
        else
          reject(
            new UploadError('Respuesta inesperada del servidor', xhr.status, 'INVALID_RESPONSE'),
          )
        return
      }
      reject(
        new UploadError(
          body?.error?.message ?? 'No se pudo enviar el archivo',
          xhr.status,
          body?.error?.code ?? `HTTP_${xhr.status}`,
        ),
      )
    }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(form)
  })
}
