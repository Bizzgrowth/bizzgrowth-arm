import path from 'node:path'
import { MediaError, run } from '../tools'
import { type AudioDemuxer, waveformFromPcm } from './plan'

/*
 * Conversiones de la Bandeja con ffmpeg/libvips como procesos hijos (sin shell). Igual que
 * la multimedia de propiedades (SEC-08/09): demuxer FORZADO por la firma, solo protocolos
 * `file,pipe`, sin metadatos en las salidas y con tiempo máximo.
 */

const SAFE = ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe']

let opusEncoder: Promise<'libopus' | 'opus'> | null = null
/** `libopus` si el ffmpeg lo trae; si no, el codificador Opus nativo (`-strict -2`). */
export function detectOpusEncoder(): Promise<'libopus' | 'opus'> {
  opusEncoder ??= run('ffmpeg', ['-hide_banner', '-encoders'], { timeoutMs: 15_000 })
    .then(({ stdout }) => (/\blibopus\b/.test(stdout) ? 'libopus' : 'opus') as 'libopus' | 'opus')
    .catch(() => 'opus' as const)
  return opusEncoder
}

/** Duración (ms) de un audio con el demuxer forzado. */
export async function audioDurationMs(file: string, demuxer: AudioDemuxer, signal?: AbortSignal) {
  try {
    const { stdout } = await run(
      'ffprobe',
      [
        ...SAFE.slice(0, 2),
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        demuxer,
        '-print_format',
        'json',
        '-show_format',
        file,
      ],
      { timeoutMs: 60_000, signal },
    )
    const d = Number(
      (JSON.parse(stdout || '{}') as { format?: { duration?: string } }).format?.duration,
    )
    return Number.isFinite(d) && d > 0 ? Math.round(d * 1000) : null
  } catch (err) {
    throw new MediaError('No se pudo leer el audio: el archivo está dañado', String(err))
  }
}

/** Forma de onda (48 barras) decodificando a PCM mono de 2 kHz (≈ 4 KB por segundo). */
export async function audioWaveform(file: string, demuxer: AudioDemuxer, signal?: AbortSignal) {
  try {
    const { stdoutBytes } = await run(
      'ffmpeg',
      [
        ...SAFE,
        '-f',
        demuxer,
        '-i',
        file,
        '-t',
        '1800',
        '-ac',
        '1',
        '-ar',
        '2000',
        '-f',
        's16le',
        '-',
      ],
      { timeoutMs: 120_000, binaryStdout: true, signal },
    )
    return waveformFromPcm(stdoutBytes ?? new Uint8Array())
  } catch {
    // La onda es decorativa: sin ella el reproductor sigue funcionando.
    return null
  }
}

/** Audio AAC en M4A (suena en Safari/iOS y en todos los navegadores). */
export async function toM4a(
  file: string,
  demuxer: AudioDemuxer,
  work: string,
  signal?: AbortSignal,
) {
  const out = path.join(work, 'play.m4a')
  await run(
    'ffmpeg',
    [
      ...SAFE,
      '-f',
      demuxer,
      '-i',
      file,
      '-vn',
      '-map_metadata',
      '-1',
      '-ac',
      '1',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-movflags',
      '+faststart',
      '-y',
      out,
    ],
    { timeoutMs: 600_000, signal },
  )
  return out
}

/** Nota de voz real de WhatsApp: OGG/Opus mono 48 kHz (Meta: «OPUS codecs only; mono»). */
export async function toVoiceOgg(
  file: string,
  demuxer: AudioDemuxer,
  work: string,
  signal?: AbortSignal,
) {
  const out = path.join(work, 'voice.ogg')
  const encoder = await detectOpusEncoder()
  await run(
    'ffmpeg',
    [
      ...SAFE,
      '-f',
      demuxer,
      '-i',
      file,
      '-vn',
      '-map_metadata',
      '-1',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-c:a',
      encoder,
      ...(encoder === 'libopus'
        ? ['-b:a', '32k', '-application', 'voip']
        : ['-strict', '-2', '-b:a', '48k']),
      '-y',
      out,
    ],
    { timeoutMs: 600_000, signal },
  )
  return out
}

/** Miniatura (≤ 480 px; los GIF/WebP animados siguen animados). */
export async function imageThumb(
  input: string,
  work: string,
  animated: boolean,
  signal?: AbortSignal,
) {
  const out = path.join(work, 'thumb.webp')
  await run(
    'vipsthumbnail',
    [
      animated ? `${input}[n=-1]` : input,
      '--size',
      '480x480>',
      '-o',
      `${out}[Q=72,keep=icc,effort=4]`,
    ],
    { timeoutMs: 120_000, signal },
  )
  return out
}

/** Vista previa web (HEIC/HEIF/TIFF → WebP ≤ 2048 px, orientación aplicada, sin EXIF/GPS). */
export async function imagePreview(input: string, work: string, signal?: AbortSignal) {
  const out = path.join(work, 'preview.webp')
  await run(
    'vipsthumbnail',
    [input, '--size', '2048x2048>', '-o', `${out}[Q=80,keep=icc,effort=4]`],
    { timeoutMs: 180_000, signal },
  )
  return out
}

/** Foto para ENVIAR por WhatsApp (JPEG ≤ 4096 px, sin metadatos). */
export async function imageForSending(input: string, work: string, signal?: AbortSignal) {
  const out = path.join(work, 'send.jpg')
  await run('vipsthumbnail', [input, '--size', '4096x4096>', '-o', `${out}[Q=85,keep=none]`], {
    timeoutMs: 180_000,
    signal,
  })
  return out
}

/** Póster del video (un cuadro, ≤ 480 px de ancho). */
export async function videoPoster(
  file: string,
  demuxer: string,
  atSec: number,
  work: string,
  signal?: AbortSignal,
) {
  const out = path.join(work, 'poster.webp')
  await run(
    'ffmpeg',
    [
      ...SAFE,
      '-ss',
      String(Math.max(0, atSec)),
      '-f',
      demuxer,
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      "scale='min(480,iw)':-2",
      '-map_metadata',
      '-1',
      '-y',
      out,
    ],
    { timeoutMs: 120_000, signal },
  )
  return out
}

/** Video H.264 + AAC en MP4 (≤ 720p, sin metadatos) para reproducir en todo y enviar. */
export async function videoToMp4(
  file: string,
  demuxer: string,
  work: string,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const out = path.join(work, 'play.mp4')
  await run(
    'ffmpeg',
    [
      ...SAFE,
      '-f',
      demuxer,
      '-i',
      file,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-vf',
      "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'",
      '-c:v',
      'libx264',
      '-preset',
      'faster',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-map_metadata',
      '-1',
      '-movflags',
      '+faststart',
      '-y',
      out,
    ],
    { timeoutMs, signal },
  )
  return out
}
