import {
  MEDIA_UPLOAD_CHUNK_BYTES,
  type MediaKind,
  type PropertyMedia,
  propertyMediaSchema,
} from '@inmobiliaria/contracts'
import { isApiErrorBody } from '@inmobiliaria/contracts/guards'
import type { DetailedError, Upload } from 'tus-js-client'
import { ApiError, api, buildUrl } from '@/lib/api-client'

/*
 * Subida reanudable de fotos y videos (protocolo tus, `tus-js-client`):
 *  - Partes de 16 MB: un corte de red solo repite la parte en curso.
 *  - Reintento automático con espera creciente (hasta ~2 min) ante errores de red o 5xx.
 *  - Reanudación: la URL de la subida se recuerda en localStorage por archivo (huella:
 *    nombre + tamaño + fecha); si se recarga la página o se vuelve a elegir el mismo archivo,
 *    continúa desde el último byte confirmado por el servidor.
 *  - Pausa/continuar y cancelar (cancelar borra lo subido en el servidor).
 * Al terminar, `POST /v1/properties/media/complete` registra el archivo y lo encola para
 * procesar (WebP / MP4 H.264). `tus-js-client` se descarga solo al subir el primer archivo.
 */

export interface UploadProgress {
  sent: number
  total: number
}

export interface UploadCallbacks {
  onProgress: (p: UploadProgress) => void
  /** Reintentando tras un error transitorio (red, servidor). */
  onRetry?: (attempt: number) => void
  onSuccess: (media: PropertyMedia) => void
  onError: (error: ApiError) => void
}

export interface UploadHandle {
  pause(): void
  resume(): void
  /** Cancela y borra lo subido. */
  cancel(): Promise<void>
}

/** Esperas entre reintentos (ms). */
const RETRY_DELAYS = [0, 1000, 3000, 5000, 10_000, 20_000, 30_000, 60_000]

function toApiError(err: Error | DetailedError): ApiError {
  const res = 'originalResponse' in err ? err.originalResponse : null
  const status = res?.getStatus() ?? 0
  if (res) {
    try {
      const body: unknown = JSON.parse(res.getBody() || 'null')
      if (isApiErrorBody(body)) {
        return new ApiError(status, body.error.code, body.error.message, body.error.details)
      }
    } catch {
      // Cuerpo no JSON (proxy): mensaje genérico.
    }
  }
  if (status === 0) {
    return new ApiError(0, 'NETWORK_ERROR', 'Sin conexión: la subida se reanudará al volver la red')
  }
  if (status === 413)
    return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'El archivo es demasiado grande')
  return new ApiError(status, `HTTP_${status}`, 'No se pudo subir el archivo')
}

/** 4xx definitivos no se reintentan (salvo conflicto de offset, bloqueo o límite de peticiones). */
function shouldRetry(err: Error | DetailedError): boolean {
  const status = 'originalResponse' in err ? (err.originalResponse?.getStatus() ?? 0) : 0
  if (status === 0 || status >= 500) return true
  return status === 409 || status === 423 || status === 429
}

export async function completeUpload(uploadId: string): Promise<PropertyMedia> {
  return api.post('/v1/properties/media/complete', { uploadId }, { schema: propertyMediaSchema })
}

/** Inicia (o reanuda) la subida de `file`. */
export async function startUpload(
  file: File,
  info: { kind: MediaKind; mime: string },
  cb: UploadCallbacks,
): Promise<UploadHandle> {
  const { Upload: TusUpload } = await import('tus-js-client')
  let finished = false
  const upload: Upload = new TusUpload(file, {
    // Absoluta: tus resuelve la `Location` relativa (`uploads/<id>`) contra este endpoint.
    endpoint: new URL(buildUrl('/v1/properties/media/uploads'), window.location.origin).href,
    chunkSize: MEDIA_UPLOAD_CHUNK_BYTES,
    retryDelays: RETRY_DELAYS,
    metadata: { filename: file.name, filetype: info.mime, kind: info.kind },
    storeFingerprintForResuming: true,
    removeFingerprintOnSuccess: true,
    onBeforeRequest(req) {
      const xhr = req.getUnderlyingObject() as XMLHttpRequest
      xhr.withCredentials = true
    },
    onShouldRetry(err, attempt) {
      const retry = shouldRetry(err)
      if (retry) cb.onRetry?.(attempt + 1)
      return retry
    },
    onProgress(sent, total) {
      cb.onProgress({ sent, total })
    },
    onError(err) {
      cb.onError(toApiError(err))
    },
    async onSuccess() {
      finished = true
      const id = upload.url?.split('/').pop() ?? ''
      try {
        cb.onSuccess(await completeUpload(id))
      } catch (e) {
        cb.onError(
          e instanceof ApiError ? e : new ApiError(0, 'NETWORK_ERROR', 'No se pudo registrar'),
        )
      }
    },
  })
  // Misma foto/video subido antes (recarga de la página, corte largo): continúa donde quedó.
  const previous = await upload.findPreviousUploads()
  const last = previous.sort((a, b) => b.creationTime.localeCompare(a.creationTime))[0]
  if (last) upload.resumeFromPreviousUpload(last)
  upload.start()
  return {
    pause: () => {
      if (!finished) void upload.abort()
    },
    resume: () => {
      if (!finished) upload.start()
    },
    cancel: async () => {
      if (finished) return
      finished = true
      await upload.abort(true).catch(() => {})
    },
  }
}

/** Reintenta el procesamiento de un archivo con error. */
export function retryProcessing(id: string): Promise<PropertyMedia> {
  return api.post(`/v1/properties/media/${id}/retry`, undefined, { schema: propertyMediaSchema })
}

/** Descarta un archivo subido que ya no se usará (la API rechaza si una propiedad lo usa). */
export async function discardMedia(id: string): Promise<void> {
  try {
    await api.delete(`/v1/properties/media/${id}`)
  } catch {
    // En uso por una propiedad guardada o ya borrado: lo limpia el mantenimiento diario.
  }
}
