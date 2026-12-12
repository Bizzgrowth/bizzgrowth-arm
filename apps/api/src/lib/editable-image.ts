import { randomUUID } from 'node:crypto'
import { IMAGE_SOURCE_MAX_BYTES, type ImageCrop, imageCropSchema } from '@inmobiliaria/contracts'
import { EXT_BY_MIME, matchesSignature, type StorageService } from '../integrations/storage'
import { AppError, errors } from './errors'
import { safeStoredImage } from './image-safety'

/*
 * Imágenes editables (logo del tenant, avatar del usuario). Ver `packages/contracts/src/images.ts`.
 * El multipart trae `file` (resultado del editor) y, opcionalmente, `source` (original reducido)
 * y `crop` (encuadre). Aquí se valida y se resuelve qué original queda y qué archivos sobran.
 */

export interface EditableImageForm {
  file: File
  source: File | null
  crop: ImageCrop | null
}

/** Lee `file`, `source` y `crop` de un multipart ya parseado. */
export function readEditableImageForm(
  form: Record<string, unknown>,
  label: string,
): EditableImageForm {
  const file = form.file
  if (!(file instanceof File)) {
    throw errors.validation(`Adjunta ${label} en el campo \`file\``, [
      { path: ['file'], message: 'Archivo requerido' },
    ])
  }
  const source = form.source instanceof File ? form.source : null
  let crop: ImageCrop | null = null
  if (typeof form.crop === 'string' && form.crop.trim() !== '') {
    let raw: unknown
    try {
      raw = JSON.parse(form.crop)
    } catch {
      throw errors.validation('Encuadre no válido', [{ path: ['crop'], message: 'JSON inválido' }])
    }
    const parsed = imageCropSchema.safeParse(raw)
    if (!parsed.success) {
      throw errors.validation('Encuadre no válido', [
        { path: ['crop'], message: 'Valores fuera de rango' },
      ])
    }
    crop = parsed.data
  }
  if (source && !crop) {
    throw errors.validation('Falta el encuadre de la imagen', [
      { path: ['crop'], message: 'Envía `crop` junto con `source`' },
    ])
  }
  return { file, source, crop }
}

interface ImageRule {
  mimes: readonly string[]
  maxBytes: number
  /** Texto para mensajes ("El logo", "La imagen"). */
  label: string
  /**
   * Validación del contenido: devuelve los bytes que se guardan (p. ej. un SVG reconstruido,
   * SEC-23) o null si no es aceptable. Por defecto, firma binaria (magic bytes) y bytes tal cual.
   */
  sanitize?: (bytes: Uint8Array, mime: string) => Uint8Array | null
}

/**
 * Valida tipo declarado, tamaño y contenido real. Devuelve bytes y tipo normalizado. Las
 * imágenes de mapa de bits se guardan sin metadatos (GPS, cámara…), sin nada anexado tras su
 * final y sin contenido oculto (`image-safety.ts`); el SVG lo reconstruye su saneador.
 */
export async function readImageFile(
  file: File,
  rule: ImageRule,
): Promise<{ bytes: Uint8Array; mime: string }> {
  const mime = file.type.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!rule.mimes.includes(mime)) {
    const allowed = rule.mimes.map((m) => m.split('/')[1]?.replace('+xml', '').toUpperCase())
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      `Formato no permitido. Usa ${allowed.join(', ')}`,
    )
  }
  if (file.size === 0) throw errors.validation('El archivo está vacío')
  if (file.size > rule.maxBytes) {
    const mb = Math.round(rule.maxBytes / (1024 * 1024))
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', `${rule.label} supera ${mb} MB`)
  }
  const raw = new Uint8Array(await file.arrayBuffer())
  const bytes = rule.sanitize ? rule.sanitize(raw, mime) : matchesSignature(raw, mime) ? raw : null
  if (!bytes) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'El contenido del archivo no coincide con su tipo o no es una imagen segura',
    )
  }
  return { bytes: mime === 'image/svg+xml' ? bytes : safeStoredImage(bytes, mime), mime }
}

export interface StoredEditableImage {
  url: string
  sourceUrl: string
  crop: ImageCrop | null
  /** Claves recién subidas: se borran si la transacción falla. */
  uploadedKeys: string[]
}

/**
 * Sube el resultado (y el original si viene) bajo `<prefix>-<uuid>.<ext>`.
 * `currentSourceUrl` es el original guardado: se reutiliza cuando solo cambia el encuadre.
 */
export async function storeEditableImage(
  storage: StorageService,
  prefix: string,
  input: EditableImageForm,
  rules: { file: ImageRule; source: Omit<ImageRule, 'maxBytes'> },
  currentSourceUrl: string | null,
): Promise<StoredEditableImage> {
  const out = await readImageFile(input.file, rules.file)
  const src = input.source
    ? await readImageFile(input.source, { ...rules.source, maxBytes: IMAGE_SOURCE_MAX_BYTES })
    : null
  if (!src && input.crop && !currentSourceUrl) {
    throw errors.validation('No hay imagen original para reajustar: sube la imagen de nuevo')
  }
  const uploadedKeys: string[] = []
  try {
    const outKey = `${prefix}-${randomUUID()}.${EXT_BY_MIME[out.mime] ?? 'bin'}`
    const stored = await storage.put(outKey, out.bytes, out.mime)
    uploadedKeys.push(outKey)
    let sourceUrl: string
    if (src) {
      const srcKey = `${prefix}-original-${randomUUID()}.${EXT_BY_MIME[src.mime] ?? 'bin'}`
      sourceUrl = (await storage.put(srcKey, src.bytes, src.mime)).url
      uploadedKeys.push(srcKey)
    } else if (input.crop && currentSourceUrl) {
      sourceUrl = currentSourceUrl
    } else {
      // Sin editor (p. ej. SVG): el archivo es su propio original.
      sourceUrl = stored.url
    }
    return { url: stored.url, sourceUrl, crop: input.crop, uploadedKeys }
  } catch (err) {
    await Promise.all(uploadedKeys.map((k) => storage.delete(k).catch(() => undefined)))
    throw err
  }
}

/** URLs que dejaron de usarse (estaban antes y ya no están). */
export function obsoleteUrls(
  before: ReadonlyArray<string | null>,
  after: ReadonlyArray<string | null>,
): string[] {
  const keep = new Set(after.filter((u): u is string => Boolean(u)))
  return [...new Set(before.filter((u): u is string => Boolean(u)))].filter((u) => !keep.has(u))
}

/** Lee un encuadre guardado (jsonb); si no es válido, null. */
export function readCrop(raw: unknown): ImageCrop | null {
  const parsed = imageCropSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}
