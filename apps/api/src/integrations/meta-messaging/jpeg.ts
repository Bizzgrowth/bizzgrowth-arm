import { readFile } from 'node:fs/promises'
import type { AiClient } from '../ai/client'
import type { StorageService } from '../storage'

/*
 * Versión JPEG de las fotos para Instagram: Instagram solo acepta PNG/JPEG ≤ 8 MB y el
 * catálogo guarda WebP. Se genera AL VUELO la primera vez que el bot la necesita y queda en
 * caché en el mismo almacenamiento, junto a la foto (ruta pública que Caddy ya sirve):
 *
 *   <tenant>/properties/<id>/[…/]image-1280.webp → <tenant>/properties/<id>/instagram/image-1280.jpg
 *   seed/[variants/]<nombre>.webp                → seed/variants/<nombre>.ig.jpg
 *
 * La conversión la hace el servicio de IA (`POST /media/to-jpeg`, Pillow; no usa el modelo):
 * la API no lleva binarios nativos de imagen (su bundle solo admite los de `API_EXTERNALS` y la
 * imagen Docker los verifica contra el lockfile), y el servicio `media` es de otra zona.
 * Lado mayor ≤ 1440 px sin agrandar, fondo blanco si hay transparencia, sin metadatos, primer
 * cuadro si es animada. Si falla, devuelve null y el pipeline manda el enlace a la ficha.
 * Al borrar la propiedad su carpeta se borra entera (caché incluida); las del seed se comparten.
 */

type Storage = Pick<StorageService, 'stat' | 'put' | 'urlFor' | 'toLocalFile'>

/** Instagram: máximo 8 MB por imagen. */
export const INSTAGRAM_MAX_IMAGE_BYTES = 8 * 1024 * 1024
/** Entrada máxima que se envía a convertir (las fotos procesadas pesan < 2 MB). */
const MAX_SOURCE_BYTES = 24 * 1024 * 1024

const UUID = '[0-9a-f-]{36}'
const PROPERTY_RE = new RegExp(
  `^(${UUID}/properties/${UUID}/)(?:[a-z0-9_-]+/)*([a-z0-9][a-z0-9._-]*)\\.[a-z0-9]+$`,
)
const SEED_RE = /^seed\/(?:variants\/)?([a-z0-9][a-z0-9._-]*)\.[a-z0-9]+$/

const extOf = (key: string) => key.split('.').pop()?.toLowerCase() ?? ''

/** Clave de la versión JPEG en caché (null = esa clave no admite caché pública). */
export function instagramJpegKey(key: string): string | null {
  const p = PROPERTY_RE.exec(key)
  if (p?.[1] && p[2]) return `${p[1]}instagram/${p[2]}.jpg`
  const s = SEED_RE.exec(key)
  if (s?.[1]) return `seed/variants/${s[1]}.ig.jpg`
  return null
}

const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/**
 * URL (de storage) de una foto en un formato que Instagram acepta: la misma si ya es JPEG/PNG;
 * si no, la versión JPEG en caché (generándola si falta). La clave YA debe estar validada como
 * del tenant o del seed (SEC-06, `checkMediaUrl`).
 */
export async function instagramImageUrl(
  deps: { storage: Storage; ai: Pick<AiClient, 'toJpeg'> },
  key: string,
): Promise<string | null> {
  const jpegKey = await ensureJpegKey(deps, key)
  return jpegKey ? deps.storage.urlFor(jpegKey) : null
}

/**
 * Clave de almacenamiento de la foto en JPEG/PNG (la misma si ya lo es; si no, la versión
 * JPEG en caché, generándola si falta). También la usa Wasi, que solo acepta
 * PNG/JPG/GIF. La clave YA debe estar validada como del tenant o del seed.
 */
export async function ensureJpegKey(
  deps: { storage: Storage; ai: Pick<AiClient, 'toJpeg'> },
  key: string,
): Promise<string | null> {
  const { storage, ai } = deps
  if (['jpg', 'jpeg', 'png'].includes(extOf(key))) return key
  const cacheKey = instagramJpegKey(key)
  if (!cacheKey || !ai.toJpeg) return null
  if (await storage.stat(cacheKey)) return cacheKey
  const src = await storage.stat(key)
  if (!src || src.size > MAX_SOURCE_BYTES) return null
  const local = await storage.toLocalFile(key)
  let source: Uint8Array
  try {
    source = new Uint8Array(await readFile(local.path))
  } finally {
    await local.cleanup()
  }
  const jpeg = await ai.toJpeg(source)
  if (!isJpeg(jpeg) || jpeg.byteLength > INSTAGRAM_MAX_IMAGE_BYTES) return null
  await storage.put(cacheKey, jpeg, 'image/jpeg')
  return cacheKey
}
