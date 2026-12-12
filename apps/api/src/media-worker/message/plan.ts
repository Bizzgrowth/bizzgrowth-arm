import { type ImageFormat, sniffImageFormat } from '@inmobiliaria/contracts'
import { sniffContainer } from '../limits'

/*
 * Multimedia de la Bandeja — decisiones PURAS (sin ffmpeg/libvips, probadas aparte):
 * qué contenedor de audio es (para FORZAR el demuxer, SEC-08), qué versiones hacen falta y la
 * forma de onda a partir de muestras PCM.
 */

export type AudioDemuxer = 'ogg' | 'matroska' | 'mov' | 'mp3' | 'aac' | 'amr' | 'wav'

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, Math.min(to, b.length)))

/** Contenedor real de un audio por su firma (null = desconocido: se rechaza). */
export function sniffAudio(b: Uint8Array): AudioDemuxer | null {
  if (b.length < 12) return null
  if (ascii(b, 0, 4) === 'OggS') return 'ogg'
  if (ascii(b, 0, 5) === '#!AMR') return 'amr'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return 'wav'
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'matroska'
  if (ascii(b, 4, 8) === 'ftyp') return 'mov'
  if (ascii(b, 0, 3) === 'ID3') return 'mp3'
  // ADTS (AAC suelto): 0xFFF1 / 0xFFF9. MPEG audio (MP3): 0xFFE0 con capa ≠ 00.
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xf6) === 0xf0) return 'aac'
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0 && ((b[1] ?? 0) & 0x06) !== 0) return 'mp3'
  return null
}

/** Fotos que el navegador muestra tal cual (el resto lleva vista previa WebP). */
const WEB_IMAGES = new Set<ImageFormat>(['jpeg', 'png', 'webp', 'gif', 'avif'])
/** Fotos que WhatsApp acepta como imagen al enviar (Meta: JPEG y PNG). */
const SENDABLE_IMAGES = new Set<ImageFormat>(['jpeg', 'png'])

export interface ImagePlan {
  format: ImageFormat
  preview: boolean
  send: boolean
}

export function planImage(head: Uint8Array, outbound: boolean): ImagePlan | null {
  const format = sniffImageFormat(head)
  if (!format) return null
  return {
    format,
    preview: !WEB_IMAGES.has(format),
    send: outbound && !SENDABLE_IMAGES.has(format),
  }
}

export interface AudioPlan {
  demuxer: AudioDemuxer
  /** AAC/M4A para los navegadores que no reproducen el original (Safari con OGG/Opus o WebM). */
  play: boolean
  /** OGG/Opus para enviar como nota de voz real (solo salientes de voz). */
  voice: boolean
}

export function planAudio(head: Uint8Array, opts: { outbound: boolean; voice: boolean }) {
  const demuxer = sniffAudio(head)
  if (!demuxer) return null
  const plan: AudioPlan = {
    demuxer,
    play: demuxer === 'ogg' || demuxer === 'matroska' || demuxer === 'amr',
    voice: opts.outbound && opts.voice && demuxer !== 'ogg',
  }
  return plan
}

export interface VideoPlan {
  demuxer: 'mov' | 'matroska' | 'avi' | 'mpeg' | 'mpegts' | 'asf'
}

export function planVideo(head: Uint8Array): VideoPlan | null {
  const c = sniffContainer(head)
  return c?.kind === 'video' ? { demuxer: c.demuxer } : null
}

/** ¿Hace falta una versión H.264/AAC en MP4 para reproducir/enviar? */
export const videoNeedsTranscode = (demuxer: VideoPlan['demuxer'], codec: string) =>
  demuxer !== 'mov' || codec !== 'h264'

/**
 * Forma de onda: `bars` barras 0–100 a partir de muestras PCM s16le mono (pico por tramo,
 * normalizado al máximo del audio para que un audio bajo también se vea).
 */
export function waveformFromPcm(pcm: Uint8Array, bars = 48): number[] {
  const samples = Math.floor(pcm.length / 2)
  if (samples === 0) return Array.from({ length: bars }, () => 0)
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2)
  const peaks: number[] = []
  const per = Math.max(1, Math.floor(samples / bars))
  for (let bar = 0; bar < bars; bar++) {
    let peak = 0
    const start = bar * per
    const end = bar === bars - 1 ? samples : Math.min(samples, start + per)
    for (let i = start; i < end; i++) {
      const v = Math.abs(view.getInt16(i * 2, true))
      if (v > peak) peak = v
    }
    peaks.push(peak)
  }
  const max = Math.max(...peaks, 1)
  return peaks.map((p) => Math.round((p / max) * 100))
}

/** Clave hermana del original: `<…>/abc.ogg` → `<…>/abc-play.m4a`. */
export function siblingKey(originalKey: string, suffix: string): string {
  const slash = originalKey.lastIndexOf('/')
  const dir = originalKey.slice(0, slash + 1)
  const name = originalKey.slice(slash + 1).replace(/\.[^.]*$/, '')
  return `${dir}${name}-${suffix}`
}
