import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3'
import {
  detectPropertyMedia,
  fail,
  PROPERTY_VIDEO_MAX_BYTES,
  propertyMediaMaxBytes,
} from '@inmobiliaria/contracts'
import { FileStore } from '@tus/file-store'
import { S3Store } from '@tus/s3-store'
import { type DataStore, Server, type Upload } from '@tus/server'
import type { Env } from '../../config/env'
import type { AuthContext } from '../../context'
import { type StorageService, s3OptionsFromEnv } from '../../integrations/storage'
import { s3ClientConfig } from '../../integrations/storage/s3'
import { safeFileName } from '../../lib/file-name'
import type { Logger } from '../../lib/logger'
import { UNSUPPORTED_TYPE_MESSAGE } from './real-type'

/*
 * Subidas reanudables (protocolo tus 1.0, `@tus/server`) para fotos y videos pesados.
 *  - Driver local: `@tus/file-store` en `<STORAGE_LOCAL_PATH>/.tus` (no servido por /media: la
 *    clave empieza por punto). Al completar, el archivo se MUEVE (rename, instantáneo) a
 *    `<tenant>/properties/<mediaId>/source.<ext>`.
 *  - Driver s3: `@tus/s3-store` con multipart nativo de S3 en `tus/<id>`; ese objeto queda como
 *    original (sin copiar 2 GB) y se borra al terminar el procesamiento.
 * Seguridad: las rutas exigen sesión + `properties:write`; cada subida guarda en sus metadatos
 * el tenant y el usuario (lo fija el SERVIDOR) y toda petición sobre una subida ajena → 404.
 * Las subidas incompletas vencen a las 24 h (`cleanupExpired`, job de mantenimiento).
 */

export const UPLOAD_EXPIRATION_MS = 24 * 60 * 60 * 1000
const UPLOAD_ID_RE = /^[a-f0-9]{32}$/

/** Error con el sobre uniforme de la API (tus lo envía como cuerpo de la respuesta). */
function tusError(status: number, code: string, message: string) {
  return { status_code: status, body: JSON.stringify(fail(code, message)) }
}

export interface UploadInfo {
  id: string
  size: number
  offset: number
  tenantId: string
  userId: string
  kind: 'image' | 'video'
  mime: string
  filename: string | null
}

export interface MediaUploads {
  readonly server: Server
  /** Marca la petición con la sesión (los hooks de tus solo reciben el Request). */
  bind(req: Request, auth: AuthContext): void
  /** Estado de una subida; null si no existe. */
  info(uploadId: string): Promise<UploadInfo | null>
  /**
   * Toma el archivo completo como original del procesamiento y devuelve su clave de storage
   * (`targetKey` en local; la propia clave tus en s3).
   */
  adopt(uploadId: string, targetKey: string, contentType: string): Promise<string>
  /** Borra los restos de una subida (archivo e info). */
  discard(uploadId: string): Promise<void>
  /** Borra las subidas incompletas vencidas (job de mantenimiento). */
  cleanupExpired(): Promise<number>
}

export function createMediaUploads(deps: {
  env: Env
  storage: StorageService
  logger: Logger
}): MediaUploads | null {
  const log = deps.logger.child({ module: 'media-uploads' })
  const sessions = new WeakMap<Request, AuthContext>()
  let datastore: DataStore
  let idPrefix = ''
  let localDir: string | null = null
  let s3: { client: S3Client; bucket: string } | null = null

  if (deps.storage.driver === 'local' && deps.storage.localRoot) {
    localDir = path.join(deps.storage.localRoot, '.tus')
    datastore = new FileStore({
      directory: localDir,
      expirationPeriodInMilliseconds: UPLOAD_EXPIRATION_MS,
    })
  } else if (deps.storage.driver === 's3') {
    const opts = s3OptionsFromEnv(deps.env)
    if (!opts) return null
    idPrefix = 'tus/'
    s3 = { client: new S3Client(s3ClientConfig(opts)), bucket: opts.bucket }
    datastore = new S3Store({
      partSize: 8 * 1024 * 1024,
      expirationPeriodInMilliseconds: UPLOAD_EXPIRATION_MS,
      s3ClientConfig: { ...s3ClientConfig(opts), bucket: opts.bucket },
    })
  } else {
    return null
  }

  const toStoreId = (uploadId: string) => `${idPrefix}${uploadId}`
  const fromStoreId = (id: string) => id.slice(idPrefix.length)

  const readInfo = (u: Upload): UploadInfo | null => {
    const m = u.metadata ?? {}
    if (!m.tenantId || !m.userId || !m.kind || !m.mime) return null
    return {
      id: fromStoreId(u.id),
      size: u.size ?? 0,
      offset: u.offset,
      tenantId: m.tenantId,
      userId: m.userId,
      kind: m.kind === 'video' ? 'video' : 'image',
      mime: m.mime,
      filename: m.filename ?? null,
    }
  }

  const server = new Server({
    path: '/v1/properties/media/uploads',
    datastore,
    maxSize: PROPERTY_VIDEO_MAX_BYTES,
    disableTerminationForFinishedUploads: true,
    // Location relativa al endpoint de creación (`…/media/uploads`): funciona detrás de
    // cualquier prefijo del proxy (`/api` en Vite y Caddy).
    generateUrl: (_req, { id }) => `uploads/${fromStoreId(id)}`,
    getFileIdFromRequest: (_req, lastPath) =>
      lastPath && UPLOAD_ID_RE.test(lastPath) ? toStoreId(lastPath) : undefined,
    namingFunction: () => toStoreId(randomBytes(16).toString('hex')),
    async onIncomingRequest(req, id) {
      const auth = sessions.get(req)
      if (!auth) throw tusError(401, 'UNAUTHORIZED', 'Inicia sesión para subir archivos')
      if (req.method === 'POST') return
      let upload: Upload
      try {
        upload = await datastore.getUpload(id)
      } catch {
        throw tusError(404, 'NOT_FOUND', 'Subida no encontrada')
      }
      // SEC-39: la subida es de quien la creó (no de todo el tenant): mismo 404 si no.
      if (upload.metadata?.tenantId !== auth.tenant.id || upload.metadata?.userId !== auth.userId) {
        throw tusError(404, 'NOT_FOUND', 'Subida no encontrada')
      }
    },
    async onUploadCreate(req, upload) {
      const auth = sessions.get(req)
      if (!auth) throw tusError(401, 'UNAUTHORIZED', 'Inicia sesión para subir archivos')
      const meta = upload.metadata ?? {}
      const filename = safeFileName(meta.filename) ?? ''
      const detected = detectPropertyMedia(filename, meta.filetype)
      if (!detected || (meta.kind && meta.kind !== detected.kind)) {
        throw tusError(415, 'UNSUPPORTED_MEDIA_TYPE', UNSUPPORTED_TYPE_MESSAGE)
      }
      if (upload.size === undefined) {
        throw tusError(400, 'BAD_REQUEST', 'Falta el tamaño del archivo (Upload-Length)')
      }
      if (upload.size === 0) throw tusError(400, 'VALIDATION_ERROR', 'El archivo está vacío')
      const max = propertyMediaMaxBytes(detected.kind)
      if (upload.size > max) {
        const label = detected.kind === 'video' ? 'El video' : 'La foto'
        throw tusError(
          413,
          'PAYLOAD_TOO_LARGE',
          `${label} supera el máximo de ${Math.round(max / 1024 / 1024)} MB`,
        )
      }
      return {
        metadata: {
          filename,
          kind: detected.kind,
          mime: detected.mime,
          tenantId: auth.tenant.id,
          userId: auth.userId,
        },
      }
    },
    onResponseError(_req, err) {
      if ('status_code' in err) return undefined
      log.error({ err }, 'error en la subida reanudable')
      return {
        status_code: 500,
        body: JSON.stringify(fail('INTERNAL_ERROR', 'No se pudo guardar la parte')),
      }
    },
  })

  return {
    server,
    bind: (req, auth) => sessions.set(req, auth),
    async info(uploadId) {
      if (!UPLOAD_ID_RE.test(uploadId)) return null
      try {
        return readInfo(await datastore.getUpload(toStoreId(uploadId)))
      } catch {
        return null
      }
    },
    async adopt(uploadId, targetKey, contentType) {
      const id = toStoreId(uploadId)
      if (localDir) {
        await deps.storage.putFile(targetKey, path.join(localDir, id), contentType, {
          move: true,
        })
        if (datastore instanceof FileStore) await datastore.configstore.delete(id)
        return targetKey
      }
      if (s3) {
        await s3.client.send(
          new DeleteObjectsCommand({
            Bucket: s3.bucket,
            Delete: { Objects: [{ Key: `${id}.info` }, { Key: `${id}.part` }], Quiet: true },
          }),
        )
        return id
      }
      throw new Error('Almacenamiento sin subidas reanudables')
    },
    async discard(uploadId) {
      try {
        await datastore.remove(toStoreId(uploadId))
      } catch {
        // Ya no existe.
      }
    },
    cleanupExpired: () => server.cleanUpExpiredUploads(),
  }
}
