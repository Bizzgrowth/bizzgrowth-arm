/*
 * Decisiones puras del procesamiento de video (probadas sin ffmpeg): dimensiones de salida,
 * versión para WhatsApp y lectura del progreso de ffmpeg.
 */

export interface Dimensions {
  width: number
  height: number
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/**
 * Ajusta dentro de `longMax`×`shortMax` (lado largo × lado corto) sin agrandar, conservando la
 * proporción y con lados pares (H.264 4:2:0). Sirve para horizontal y vertical.
 */
export function fitWithin(src: Dimensions, longMax: number, shortMax: number): Dimensions {
  const landscape = src.width >= src.height
  const long = landscape ? src.width : src.height
  const short = landscape ? src.height : src.width
  const scale = Math.min(1, longMax / long, shortMax / short)
  const l = even(long * scale)
  const s = even(short * scale)
  return landscape ? { width: l, height: s } : { width: s, height: l }
}

/** Dimensiones mostradas: los teléfonos graban girado y marcan la rotación en metadatos. */
export function displayDimensions(coded: Dimensions, rotation: number): Dimensions {
  const r = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360
  return r === 90 || r === 270 ? { width: coded.height, height: coded.width } : coded
}

/** Versión principal: ≤ 1080p (1920×1080 en horizontal, 1080×1920 en vertical). */
export const MAIN_LONG = 1920
export const MAIN_SHORT = 1080

/** Tope de WhatsApp (16 MB) con margen para el contenedor MP4. */
export const WHATSAPP_TARGET_BYTES = Math.floor(15.2 * 1024 * 1024)
const WHATSAPP_AUDIO_KBPS = 64
/** Por debajo de esto el video se ve mal: mejor mandar el enlace. */
const WHATSAPP_MIN_VIDEO_KBPS = 300

export interface WhatsappPlan extends Dimensions {
  videoKbps: number
  audioKbps: number
}

/**
 * Bitrate y resolución para que el video quepa en ~15 MB según su duración. null = no cabe
 * con una calidad aceptable (el bot comparte el enlace).
 */
export function planWhatsapp(
  source: Dimensions,
  durationSec: number,
  hasAudio: boolean,
  factor = 1,
  targetBytes = WHATSAPP_TARGET_BYTES,
): WhatsappPlan | null {
  if (!(durationSec > 0)) return null
  const totalKbps = (targetBytes * 8 * 0.96 * factor) / 1000 / durationSec
  const audioKbps = hasAudio ? WHATSAPP_AUDIO_KBPS : 0
  const videoKbps = Math.floor(Math.min(2500, totalKbps - audioKbps))
  if (videoKbps < WHATSAPP_MIN_VIDEO_KBPS) return null
  // Lado corto según el presupuesto (más bits → más resolución).
  const short = videoKbps >= 1800 ? 720 : videoKbps >= 1000 ? 540 : videoKbps >= 600 ? 480 : 360
  const dims = fitWithin(source, Math.round((short * 16) / 9), short)
  return { ...dims, videoKbps, audioKbps }
}

/** Segundo del póster: un cuadro representativo (no el primero, a menudo negro). */
export function posterSecond(durationSec: number): number {
  if (!(durationSec > 0)) return 0
  return Math.min(1.5, durationSec * 0.1)
}

/** `out_time_us=` de `ffmpeg -progress pipe:1` → fracción 0..1. */
export function progressFraction(line: string, durationSec: number): number | null {
  const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim())
  if (!m || !(durationSec > 0)) return null
  // `out_time_ms` de ffmpeg también va en microsegundos (error histórico de nombre).
  return Math.max(0, Math.min(1, Number(m[1]) / 1_000_000 / durationSec))
}

/** HDR (HLG / PQ) de iPhone y Android: requiere mapeo de tonos a SDR. */
export function isHdr(colorTransfer: string | undefined): boolean {
  return colorTransfer === 'arib-std-b67' || colorTransfer === 'smpte2084'
}

// ------------------------------------------------------------------ versiones por ancho

/**
 * Anchos de las versiones WebP (srcset). La web elige según el tamaño en pantalla: 320 tablas y
 * tiras, 480/640 tarjetas (móvil / escritorio), 960 foto principal en móvil, 1280/2560 detalle y
 * visor en escritorio.
 */
export const IMAGE_VARIANT_WIDTHS = [320, 480, 640, 960, 1280, 2560] as const

/**
 * Anchos a generar para una imagen de `width` px: solo los MENORES (nunca se agranda). La
 * propia imagen completa el juego como versión mayor.
 */
export function variantWidths(
  width: number,
  widths: readonly number[] = IMAGE_VARIANT_WIDTHS,
): number[] {
  if (!(width > 0)) return []
  return widths.filter((w) => w < width)
}

/** Alto proporcional de una versión (mismo redondeo que libvips). */
export function scaledHeight(src: Dimensions, width: number): number {
  return Math.max(1, Math.round((src.height * width) / src.width))
}

// ------------------------------------------------------------------ HLS

/** Escalera de calidades del video adaptativo (lado corto) y su tope de bitrate. */
export const HLS_LADDER = [
  { short: 360, maxKbps: 900, audioKbps: 96 },
  { short: 540, maxKbps: 1600, audioKbps: 96 },
  { short: 720, maxKbps: 3000, audioKbps: 128 },
  { short: 1080, maxKbps: 6000, audioKbps: 128 },
] as const

/** Duración objetivo de cada segmento (s): equilibrio entre arranque rápido y peticiones. */
export const HLS_SEGMENT_SECONDS = 4

export interface HlsRendition extends Dimensions {
  /** Nombre de la carpeta y de la calidad (`360p`). */
  name: string
  maxKbps: number
  audioKbps: number
}

/**
 * Calidades HLS para un video ya convertido de `src` (≤ 1080p): las de la escalera que no
 * agrandan (lado corto ≤ el del video). Si el video es más chico que 360p, una sola calidad
 * con su tamaño. Ordenadas de menor a mayor: la primera es con la que arranca Safari.
 */
export function hlsRenditions(src: Dimensions): HlsRendition[] {
  const short = Math.min(src.width, src.height)
  const long = Math.max(src.width, src.height)
  const steps = HLS_LADDER.filter((s) => s.short <= short)
  if (steps.length === 0) {
    const dims = fitWithin(src, long, short)
    return [{ ...dims, name: `${Math.min(dims.width, dims.height)}p`, maxKbps: 900, audioKbps: 96 }]
  }
  return steps.map((s) => ({
    ...fitWithin(src, Math.round((s.short * long) / short), s.short),
    name: `${s.short}p`,
    maxKbps: s.maxKbps,
    audioKbps: s.audioKbps,
  }))
}
