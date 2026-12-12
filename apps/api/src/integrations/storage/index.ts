import type { Readable } from 'node:stream'
import type { Env } from '../../config/env'
import { errors } from '../../lib/errors'
import type { Logger } from '../../lib/logger'
import { createLocalStorage } from './local'
import { createS3Storage, type S3Options } from './s3'

/**
 * Almacenamiento de archivos (imágenes/videos de propiedades, logos, adjuntos, documentos).
 * Drivers: `local` (volumen, servido por `GET /media/*`) y `s3` (cualquier servicio S3).
 * Las CLAVES las arma siempre el servidor: `<tenantId>/<carpeta>/<uuid>.<ext>`; nunca el nombre
 * que envía el cliente. Si el driver elegido no tiene configuración → "no configurado".
 */
export {
  contentTypeOf,
  EXT_BY_MIME,
  isSafeKey,
  MIME_BY_EXT,
  matchesSignature,
} from './files'

export interface StoredObject {
  key: string
  url: string
  size: number
  contentType: string
}

/** Rango de bytes inclusivo (`Range: bytes=start-end`). */
export interface ByteRange {
  start: number
  end: number
}

export interface StorageService {
  readonly driver: 'local' | 's3' | 'none'
  readonly configured: boolean
  /** Directorio raíz del driver local (subidas reanudables y procesamiento); solo `local`. */
  readonly localRoot?: string
  put(key: string, body: Uint8Array, contentType: string): Promise<StoredObject>
  /**
   * Guarda un archivo del disco (videos grandes: sin cargarlo en memoria). `move` lo mueve
   * en vez de copiarlo cuando es posible (driver local).
   */
  putFile(
    key: string,
    filePath: string,
    contentType: string,
    opts?: { move?: boolean },
  ): Promise<StoredObject>
  /** Borra la clave; no falla si no existe. */
  delete(key: string): Promise<void>
  /**
   * Borra TODO lo que hay bajo una carpeta (`<prefijo>/…`, p. ej. las playlists y segmentos HLS
   * de un video). El prefijo es una clave segura sin `/` final; no falla si no existe.
   */
  deletePrefix(prefix: string): Promise<void>
  /**
   * nombres de las carpetas INMEDIATAS bajo `prefix` (clave segura sin `/` final; `''` =
   * la raíz), como mucho `limit`. Para barridos de mantenimiento (fotos de perfil huérfanas).
   */
  listFolders(prefix: string, limit: number): Promise<string[]>
  /** URL pública de una clave. */
  urlFor(key: string): string
  /** Clave a partir de una URL guardada; null si la URL no es de este almacenamiento. */
  keyFromUrl(url: string): string | null
  /** Tamaño, fecha y tipo; null si no existe. */
  stat(key: string): Promise<{ size: number; mtime: Date; contentType: string } | null>
  /**
   * Lectura para servir `GET /media/*` (solo driver local; s3 devuelve null). Con `range`
   * devuelve solo esos bytes (`size` sigue siendo el total del archivo).
   */
  get(
    key: string,
    range?: ByteRange,
  ): Promise<{ stream: Readable; size: number; contentType: string; mtime?: Date } | null>
  /** Primeros `bytes` del archivo (verificar la firma real) o null si no existe. */
  readHead(key: string, bytes: number): Promise<Uint8Array | null>
  /**
   * Ruta local legible del archivo para procesarlo (ffmpeg/libvips). Local: la del volumen
   * (sin copia); s3: lo descarga a un temporal que `cleanup` borra.
   */
  toLocalFile(key: string, tmpDir?: string): Promise<{ path: string; cleanup(): Promise<void> }>
}

function notConfigured(): StorageService {
  const fail = async (): Promise<never> => {
    throw errors.notConfigured('El almacenamiento de archivos')
  }
  return {
    driver: 'none',
    configured: false,
    put: fail,
    putFile: fail,
    delete: async () => {},
    deletePrefix: async () => {},
    listFolders: async () => [],
    urlFor: (key) => `/media/${key}`,
    keyFromUrl: () => null,
    stat: async () => null,
    get: async () => null,
    readHead: async () => null,
    toLocalFile: fail,
  }
}

/** Variables del almacenamiento (la API pasa su `Env`; el servicio `media`, el suyo). */
export type StorageEnv = Pick<
  Env,
  | 'STORAGE_DRIVER'
  | 'STORAGE_LOCAL_PATH'
  | 'STORAGE_PUBLIC_URL'
  | 'S3_ENDPOINT'
  | 'S3_REGION'
  | 'S3_BUCKET'
  | 'S3_ACCESS_KEY_ID'
  | 'S3_SECRET_ACCESS_KEY'
  | 'S3_PUBLIC_URL'
  | 'S3_FORCE_PATH_STYLE'
>

/** Opciones S3 desde el entorno; null si falta configuración obligatoria. */
export function s3OptionsFromEnv(env: StorageEnv): S3Options | null {
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null
  return {
    bucket: env.S3_BUCKET,
    region: env.S3_REGION ?? 'us-east-1',
    endpoint: env.S3_ENDPOINT,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    publicUrl: env.S3_PUBLIC_URL,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  }
}

export function createStorageFromEnv(env: StorageEnv, logger: Logger): StorageService {
  const log = logger.child({ module: 'storage' })
  if (env.STORAGE_DRIVER === 's3') {
    const s3 = s3OptionsFromEnv(env)
    if (!s3) {
      log.warn(
        'STORAGE_DRIVER=s3 sin S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY: no configurado',
      )
      return notConfigured()
    }
    return createS3Storage(s3)
  }
  if (!env.STORAGE_LOCAL_PATH) {
    log.warn('STORAGE_LOCAL_PATH no definida: almacenamiento no configurado')
    return notConfigured()
  }
  return createLocalStorage({ root: env.STORAGE_LOCAL_PATH, publicUrl: env.STORAGE_PUBLIC_URL })
}
