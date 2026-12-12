import { sniffImageFormat } from '@inmobiliaria/contracts'

/** Utilidades de claves y tipos de archivo (sin dependencias de terceros). */

const SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$/

/** Valida una clave relativa (sin `..`, sin `/` inicial, caracteres seguros). */
export function isSafeKey(key: string): boolean {
  return (
    SAFE_KEY_RE.test(key) &&
    !key.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
  )
}

export const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  mpg: 'video/mpeg',
  ts: 'video/mp2t',
  wmv: 'video/x-ms-wmv',
  // Video adaptativo (HLS): lista de reproducción y segmentos fMP4. Caddy usa los mismos tipos.
  m3u8: 'application/vnd.apple.mpegurl',
  m4s: 'video/iso.segment',
  pdf: 'application/pdf',
  // audios y notas de voz de la Bandeja (privados: los sirve la API, no Caddy).
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  amr: 'audio/amr',
  wav: 'audio/wav',
  weba: 'audio/webm',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
}

export const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  // Solo para el original `source.*` (nunca se sirve): las salidas son siempre WebP/JPEG.
  'image/tiff': 'tif',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'video/3gpp2': '3g2',
  'video/mpeg': 'mpg',
  'video/mp2t': 'ts',
  'video/x-ms-wmv': 'wmv',
  'application/pdf': 'pdf',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'weba',
  'text/plain': 'txt',
  'text/markdown': 'md',
}

export function contentTypeOf(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? ''
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

/**
 * Verifica la "firma" (magic bytes) del archivo frente al tipo declarado: evita subir un
 * ejecutable/HTML renombrado como imagen. Texto y SVG se aceptan sin firma binaria.
 */
export function matchesSignature(bytes: Uint8Array, mime: string): boolean {
  const b = (i: number) => bytes[i] ?? -1
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  // Contenedor ISO-BMFF (MP4/MOV/3GP/HEIF/AVIF): caja `ftyp` con su marca principal.
  const brand = ascii(4, 8) === 'ftyp' ? ascii(8, 12) : null
  // Imágenes: la firma real (fuente única `image-signature.ts`) debe ser del tipo declarado.
  // HEIC/HEIF/AVIF comparten contenedor y decodificador: cualquiera de la familia vale.
  const image = sniffImageFormat(bytes)
  switch (mime) {
    case 'image/jpeg':
      return image === 'jpeg'
    case 'image/png':
      return image === 'png'
    case 'image/webp':
      return image === 'webp'
    case 'image/gif':
      return image === 'gif'
    case 'image/avif':
    case 'image/heic':
    case 'image/heif':
      return image === 'heic' || image === 'avif'
    case 'image/tiff':
      return image === 'tiff'
    case 'image/bmp':
      return image === 'bmp'
    case 'video/mp4':
    case 'video/quicktime':
    case 'video/3gpp':
    case 'video/3gpp2':
      // MOV antiguos no traen `ftyp`: empiezan con átomos `moov`/`mdat`/`wide`/`free`/`skip`.
      return brand !== null || /^(moov|mdat|wide|free|skip|pnot)$/.test(ascii(4, 8))
    case 'video/webm':
    case 'video/x-matroska':
      return b(0) === 0x1a && b(1) === 0x45 && b(2) === 0xdf && b(3) === 0xa3
    case 'video/x-msvideo':
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'AVI '
    case 'video/mpeg':
      return b(0) === 0x00 && b(1) === 0x00 && b(2) === 0x01 && (b(3) === 0xba || b(3) === 0xb3)
    case 'video/mp2t':
      // Paquetes TS de 188 bytes (o M2TS de 192 con 4 bytes de marca de tiempo).
      return (b(0) === 0x47 && (bytes.length <= 188 || b(188) === 0x47)) || b(4) === 0x47
    case 'video/x-ms-wmv':
      return b(0) === 0x30 && b(1) === 0x26 && b(2) === 0xb2 && b(3) === 0x75
    case 'application/pdf':
      return ascii(0, 5) === '%PDF-'
    case 'image/svg+xml':
    case 'text/plain':
    case 'text/markdown':
      return true
    default:
      return false
  }
}
