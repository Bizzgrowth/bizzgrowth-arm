/*
 * Endurecimiento del servicio `media` frente a archivos maliciosos (SEC-08 / SEC-09 de
 *). Funciones puras (probadas sin ffmpeg).
 *
 *  - SEC-08: ffmpeg/ffprobe nunca adivinan el formato del original: se FUERZA el demuxer según la
 *    firma real del archivo (`-f mov|matroska|avi|mpeg|mpegts|asf`) y solo se permiten los
 *    protocolos `file,pipe` (`-protocol_whitelist`). Así un "video" que en realidad es una lista
 *    de reproducción HLS/concat/ffconcat que apunta a otros archivos del servidor (o a una URL)
 *    no se abre como tal: falla como archivo dañado.
 *  - SEC-09: límites de píxeles (fotos: antes de decodificar, por la cabecera → las "bombas de
 *    descompresión" no llegan a ocupar memoria), de duración, resolución y cuadros (videos), y
 *    tiempo máximo por trabajo.
 */

import { ftypBrands, type ImageFormat, sniffImageFormat } from '@inmobiliaria/contracts'

export type ContainerSniff =
  | { kind: 'image'; format: ImageFormat }
  | { kind: 'video'; demuxer: 'mov' | 'matroska' | 'avi' | 'mpeg' | 'mpegts' | 'asf' }

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, Math.min(to, b.length)))

const MOV_ATOMS = /^(ftyp|moov|mdat|wide|free|skip|pnot|uuid)$/

/** ¿Hay una caja/átomo ISO-BMFF válida en `at` (tamaño ≥ 8 y tipo conocido)? */
function isoAtomAt(b: Uint8Array, at: number): boolean {
  if (b.length < at + 8) return false
  const size =
    (((b[at] ?? 0) << 24) |
      ((b[at + 1] ?? 0) << 16) |
      ((b[at + 2] ?? 0) << 8) |
      (b[at + 3] ?? 0)) >>>
    0
  return (size === 1 || size >= 8) && MOV_ATOMS.test(ascii(b, at + 4, at + 8))
}

/** Sincronía de MPEG-TS: byte 0x47 cada `packet` bytes (3 paquetes seguidos). */
const tsSync = (b: Uint8Array, offset: number, packet: number) =>
  b.length >= offset + 2 * packet + 1 &&
  b[offset] === 0x47 &&
  b[offset + packet] === 0x47 &&
  b[offset + 2 * packet] === 0x47

/**
 * Contenedor real según los primeros bytes (≥ 512 recomendados). null = desconocido (se
 * rechaza: el original no es ninguno de los formatos admitidos).
 */
export function sniffContainer(b: Uint8Array): ContainerSniff | null {
  if (b.length < 12) return null
  // Fotos: fuente única de firmas (contracts/image-signature.ts).
  const image = sniffImageFormat(b)
  if (image) return { kind: 'image', format: image }
  // Cualquier otro ISO-BMFF con `ftyp` (MP4/MOV/3GP…) se abre como MOV.
  if (ftypBrands(b)) return { kind: 'video', demuxer: 'mov' }
  // MOV antiguos sin `ftyp`: dos átomos válidos seguidos.
  if (isoAtomAt(b, 0)) {
    const size =
      (((b[0] ?? 0) << 24) | ((b[1] ?? 0) << 16) | ((b[2] ?? 0) << 8) | (b[3] ?? 0)) >>> 0
    if (size === 1 || size >= b.length || isoAtomAt(b, size))
      return { kind: 'video', demuxer: 'mov' }
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return { kind: 'video', demuxer: 'matroska' }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'AVI ')
    return { kind: 'video', demuxer: 'avi' }
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && (b[3] === 0xba || b[3] === 0xb3))
    return { kind: 'video', demuxer: 'mpeg' }
  if (tsSync(b, 0, 188) || tsSync(b, 4, 192)) return { kind: 'video', demuxer: 'mpegts' }
  if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75)
    return { kind: 'video', demuxer: 'asf' }
  return null
}

export interface ImageLimits {
  maxPixels: number
  /** Lado mayor máximo (también protege de 1 × 100 000 000). */
  maxSide: number
  /** Cuadros × píxeles de un GIF/WebP animado. */
  maxAnimatedPixels: number
  /** Cuadros de un GIF/WebP animado (1 × 1 px con un millón de cuadros también es una bomba). */
  maxFrames: number
}

export interface VideoLimits {
  maxSeconds: number
  maxSide: number
  maxFrames: number
}

export function imageLimitsFromEnv(env: { MEDIA_IMAGE_MAX_MEGAPIXELS: number }): ImageLimits {
  const maxPixels = env.MEDIA_IMAGE_MAX_MEGAPIXELS * 1_000_000
  return { maxPixels, maxSide: 30_000, maxAnimatedPixels: maxPixels * 4, maxFrames: 1000 }
}

export function videoLimitsFromEnv(env: {
  MEDIA_VIDEO_MAX_SECONDS: number
  MEDIA_VIDEO_MAX_SIDE: number
  MEDIA_VIDEO_MAX_FRAMES: number
}): VideoLimits {
  return {
    maxSeconds: env.MEDIA_VIDEO_MAX_SECONDS,
    maxSide: env.MEDIA_VIDEO_MAX_SIDE,
    maxFrames: env.MEDIA_VIDEO_MAX_FRAMES,
  }
}

/**
 * Mensaje para la inmobiliaria si la foto excede los límites; null si está bien. `pages` solo
 * cuenta en animaciones (GIF/WebP): de un TIFF o HEIC con varias imágenes se usa la primera.
 */
export function imageLimitError(
  dims: { width: number; height: number; pages: number },
  l: ImageLimits,
): string | null {
  const pixels = dims.width * dims.height
  if (pixels > l.maxPixels || Math.max(dims.width, dims.height) > l.maxSide) {
    return `La imagen es demasiado grande (${dims.width}×${dims.height}): máximo ${Math.round(l.maxPixels / 1_000_000)} megapíxeles`
  }
  if (dims.pages > l.maxFrames || (dims.pages > 1 && pixels * dims.pages > l.maxAnimatedPixels)) {
    return 'La animación es demasiado grande (muchos cuadros): súbela como video'
  }
  return null
}

/**
 * Ancho y alto de un BMP leídos de su cabecera (sin decodificar): libvips no abre BMP, así que
 * el límite de píxeles se comprueba aquí antes de pasarlo a ffmpeg. null si no es legible.
 */
export function bmpDimensions(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 26 || b[0] !== 0x42 || b[1] !== 0x4d) return null
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const dib = view.getUint32(14, true)
  const [width, height] =
    dib === 12
      ? [view.getUint16(18, true), view.getUint16(20, true)]
      : [view.getInt32(18, true), Math.abs(view.getInt32(22, true))]
  return width > 0 && height > 0 ? { width, height } : null
}

/** Mensaje para la inmobiliaria si el video excede los límites; null si está bien. */
export function videoLimitError(
  probe: { durationSec: number; width: number; height: number; fps: number | null },
  l: VideoLimits,
): string | null {
  if (probe.durationSec > l.maxSeconds) {
    return `El video es demasiado largo: máximo ${Math.round(l.maxSeconds / 60)} minutos`
  }
  if (Math.max(probe.width, probe.height) > l.maxSide) {
    return `La resolución del video es demasiado alta (${probe.width}×${probe.height}): máximo 8K`
  }
  const fps = probe.fps && probe.fps > 0 ? probe.fps : 30
  if (fps > 1000 || probe.durationSec * fps > l.maxFrames) {
    return 'El video tiene demasiados cuadros por segundo o es demasiado largo'
  }
  return null
}

/** Tiempo máximo de una conversión de video: max(10 min, 6 × duración). */
export function videoTimeoutMs(durationSec: number): number {
  return Math.max(10 * 60_000, Math.ceil(durationSec * 6 * 1000))
}

/** "30000/1001" → 29.97; null si no se puede leer. */
export function parseRate(rate: string | undefined): number | null {
  if (!rate) return null
  const [n, d] = rate.split('/').map(Number)
  if (n === undefined || !Number.isFinite(n)) return null
  const v = d ? n / d : n
  return Number.isFinite(v) && v > 0 ? v : null
}
