/*
 * Formato REAL de una imagen por su firma (magic bytes), nunca por la extensión ni por el
 * `Content-Type` que manda el cliente. Sin dependencias: lo usan la API (validación al
 * registrar), el servicio `media` (formato del original antes de abrirlo) y la web (aviso
 * inmediato si el archivo elegido no es una imagen admitida).
 *
 * Basta con los primeros 64 bytes (se recomiendan 512: algunas cajas `ftyp` de HEIF son largas).
 * Cada formato comprueba su propia longitud mínima (JPEG 3 bytes, GIF 6, PNG 8, el resto 12+).
 */

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'gif' | 'heic' | 'avif' | 'tiff' | 'bmp'

/** MIME canónico de cada formato (el que se guarda en `property_media.mime_type`). */
export const IMAGE_FORMAT_MIME: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  avif: 'image/avif',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
}

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, Math.min(to, b.length)))

const u32be = (b: Uint8Array, at: number) =>
  (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>>
  0
const u32le = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>>
  0
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8)

/** Marcas `ftyp` de la familia HEIF (iPhone: heic/heix; secuencias: heim/heis/hevm/hevs). */
const HEIF_BRANDS = /^(hei[cxms]|hev[cxms]|mif[12]|msf1)$/
const AVIF_BRANDS = /^avi[fs]$/

/** Marca principal y compatibles de la caja `ftyp` (ISO-BMFF), o null si no hay. */
export function ftypBrands(b: Uint8Array): { major: string; compatible: string[] } | null {
  if (b.length < 12 || ascii(b, 4, 8) !== 'ftyp') return null
  const size = u32be(b, 0)
  if (size < 16 || size > 4096) return { major: ascii(b, 8, 12), compatible: [] }
  const compatible: string[] = []
  for (let at = 16; at + 4 <= Math.min(size, b.length); at += 4)
    compatible.push(ascii(b, at, at + 4))
  return { major: ascii(b, 8, 12), compatible }
}

/** Cabecera DIB plausible de un BMP ("BM" solo son 2 bytes: se exige una cabecera válida). */
function isBmp(b: Uint8Array): boolean {
  if (b.length < 30 || b[0] !== 0x42 || b[1] !== 0x4d) return false
  const dib = u32le(b, 14)
  if (dib === 12) return u16le(b, 22) === 1 // BITMAPCOREHEADER (OS/2): planos = 1
  return [40, 52, 56, 64, 108, 124].includes(dib) && u16le(b, 26) === 1
}

/** Formato real de la imagen; null si no es ninguno de los admitidos. */
export function sniffImageFormat(b: Uint8Array): ImageFormat | null {
  if (b.length < 3) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (
    b[0] === 0x89 &&
    ascii(b, 1, 4) === 'PNG' &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  )
    return 'png'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp'
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'gif'
  const ftyp = ftypBrands(b)
  if (ftyp) {
    if (AVIF_BRANDS.test(ftyp.major)) return 'avif'
    if (HEIF_BRANDS.test(ftyp.major)) {
      // `mif1` genérico: AVIF si lo declara compatible y no declara HEVC.
      const avif = ftyp.compatible.some((c) => AVIF_BRANDS.test(c))
      const hevc = ftyp.compatible.some((c) => /^he[iv][cxms]$/.test(c))
      return avif && !hevc ? 'avif' : 'heic'
    }
    return null
  }
  // TIFF clásico (II*\0 / MM\0*) y BigTIFF (II+\0 / MM\0+). El RAW de Canon (CR2) también
  // empieza así, pero no es una foto que libvips sepa revelar: se rechaza (ver abajo).
  const tiffHead = ascii(b, 0, 4)
  if (tiffHead === 'II*\0' || tiffHead === 'MM\0*' || tiffHead === 'II+\0' || tiffHead === 'MM\0+')
    return ascii(b, 8, 10) === 'CR' ? null : 'tiff'
  if (isBmp(b)) return 'bmp'
  return null
}

/**
 * Formatos de imagen que se RECONOCEN pero no se aceptan, para decirlo con claridad en vez de
 * un genérico "no es una imagen". JPEG XL: libvips marca su cargador como no seguro para
 * archivos de terceros (`untrusted`), así que no se abre en el servidor.
 */
export function unsupportedImageFormat(b: Uint8Array): string | null {
  // JPEG XL: código directo (FF 0A) o contenedor ISO-BMFF con la caja `JXL `.
  if (b[0] === 0xff && b[1] === 0x0a) return 'JPEG XL'
  if (u32be(b, 0) === 12 && ascii(b, 4, 8) === 'JXL ' && u32be(b, 8) === 0x0d0a870a)
    return 'JPEG XL'
  if (ascii(b, 0, 4) === '8BPS') return 'Photoshop (PSD)'
  const ftyp = ftypBrands(b)
  if (ftyp?.major === 'crx ') return 'RAW de cámara (CR3)'
  if (ascii(b, 0, 4) === 'II*\0' && ascii(b, 8, 10) === 'CR') return 'RAW de cámara (CR2)'
  return null
}

/** MIME canónico por la firma real; null si no es una imagen admitida. */
export function sniffImageMime(b: Uint8Array): string | null {
  const f = sniffImageFormat(b)
  return f ? IMAGE_FORMAT_MIME[f] : null
}
