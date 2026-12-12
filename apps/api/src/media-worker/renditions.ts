import { randomBytes } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { StoredMediaVariant } from '../db/schema'
import type { StorageService } from '../integrations/storage'
import { contentTypeOf } from '../integrations/storage'
import { videoTimeoutMs } from './limits'
import {
  type Dimensions,
  HLS_SEGMENT_SECONDS,
  type HlsRendition,
  hlsRenditions,
  progressFraction,
  scaledHeight,
  variantWidths,
} from './plan'
import { run } from './tools'

/*
 * Versiones livianas de la multimedia, comunes al procesamiento de archivos nuevos
 * y al relleno de los existentes:
 *  - Fotos y pósters: WebP por ancho (320/480/640/960/1280/2560, solo menores que el original) para
 *    `srcset`. Nombres: `<carpeta>/image-640.webp` (multimedia procesada) o
 *    `<carpeta>/variants/<nombre>-640.webp` (fotos del seed y URLs heredadas).
 *  - Videos: HLS fMP4 (CMAF) con calidades 360/540/720/1080p sin agrandar, segmentos de 4 s y
 *    playlist maestra en `<carpeta>/hls-<aleatorio>/master.m3u8`. El sufijo aleatorio hace que
 *    las URLs sean inmutables aunque se regenere (caché de un año en `/media`).
 */

export interface RenditionDeps {
  storage: StorageService
  env: { MEDIA_VIDEO_PRESET: string; MEDIA_VIDEO_CRF: number; MEDIA_FFMPEG_THREADS: number }
  signal?: AbortSignal
}

// ------------------------------------------------------------------ claves

const PROCESSED_RE = /^(.+\/properties\/[^/]+)\/(image|poster)\.webp$/

/**
 * Prefijo de las versiones por ancho de una clave (sin `-<ancho>.webp`):
 *   `<t>/properties/<id>/image.webp` → `<t>/properties/<id>/image`
 *   `seed/casa-01.webp`               → `seed/variants/casa-01`
 */
export function variantPrefix(key: string): string {
  const m = PROCESSED_RE.exec(key)
  if (m) return `${m[1]}/${m[2]}`
  const dir = path.posix.dirname(key)
  const base = path.posix.basename(key).replace(/\.[^.]+$/, '')
  return dir === '.' ? `variants/${base}` : `${dir}/variants/${base}`
}

/** Carpeta nueva para el HLS de un video (junto a su `video.mp4`). */
export function hlsFolder(videoKey: string): string {
  const dir = path.posix.dirname(videoKey)
  return `${dir === '.' ? '' : `${dir}/`}hls-${randomBytes(4).toString('hex')}`
}

/** Carpeta de una playlist maestra (`…/hls-ab12cd34/master.m3u8` → `…/hls-ab12cd34`). */
export function hlsFolderOf(masterKey: string): string {
  return path.posix.dirname(masterKey)
}

// ------------------------------------------------------------------ fotos y pósters

/**
 * Genera y guarda las versiones WebP por ancho de `input` (dimensiones `src`). Si una versión ya
 * existe en el storage (fotos del seed, compartidas por todos los tenants) no se rehace.
 * Devuelve las versiones de menor a mayor, SIN incluir el original.
 */
export async function createWidthVariants(
  deps: RenditionDeps,
  opts: {
    input: string
    src: Dimensions
    /** Clave de la imagen original (define los nombres de las versiones). */
    key: string
    work: string
    animated?: boolean
  },
): Promise<StoredMediaVariant[]> {
  const prefix = variantPrefix(opts.key)
  const out: StoredMediaVariant[] = []
  for (const width of variantWidths(opts.src.width)) {
    const key = `${prefix}-${width}.webp`
    const height = scaledHeight(opts.src, width)
    if (!(await deps.storage.stat(key))) {
      const file = path.join(opts.work, `variant-${width}.webp`)
      // `<ancho>x` = solo el ancho (el alto sigue la proporción). Calidad algo menor en las
      // chicas: en una tarjeta o una tabla no se nota y pesan la mitad.
      const q = width <= 640 ? 74 : 80
      await run(
        'vipsthumbnail',
        [
          opts.animated ? `${opts.input}[n=-1]` : opts.input,
          '--size',
          `${width}x`,
          '-o',
          `${file}[Q=${q},keep=icc,effort=4]`,
        ],
        { timeoutMs: 120_000, signal: deps.signal },
      )
      await deps.storage.putFile(key, file, 'image/webp', { move: true })
    }
    out.push({ key, width, height })
  }
  return out
}

/** Juego completo para `srcset`: versiones + el original como mayor (si no lo supera el tope). */
export function withOriginal(
  variants: StoredMediaVariant[],
  original: StoredMediaVariant,
  maxWidth = 2560,
): StoredMediaVariant[] {
  if (original.width > maxWidth && variants.some((v) => v.width >= maxWidth)) return variants
  return [...variants, original]
}

// ------------------------------------------------------------------ HLS

/** Argumentos de ffmpeg para todas las calidades en una pasada (un solo decodificado). */
export function hlsArgs(opts: {
  input: string
  outDir: string
  renditions: HlsRendition[]
  hasAudio: boolean
  preset: string
  crf: number
  /** Formato de entrada forzado (nuestro `video.mp4` = `mov`; heredados según su firma). */
  demuxer?: string
}): string[] {
  const { renditions: rs, hasAudio } = opts
  const split = `[0:v]split=${rs.length}${rs.map((_, i) => `[s${i}]`).join('')}`
  const scales = rs.map(
    (r, i) => `[s${i}]scale=${r.width}:${r.height}:flags=lanczos,format=yuv420p[v${i}]`,
  )
  // Formato fijo y solo archivos locales (SEC-08): nunca se adivina el contenedor.
  const args = [
    '-protocol_whitelist',
    'file,pipe',
    '-f',
    opts.demuxer ?? 'mov',
    '-i',
    opts.input,
    '-filter_complex',
    [split, ...scales].join(';'),
  ]
  rs.forEach((r, i) => {
    args.push('-map', `[v${i}]`)
    if (hasAudio) args.push('-map', '0:a:0')
    args.push(`-maxrate:v:${i}`, `${r.maxKbps}k`, `-bufsize:v:${i}`, `${r.maxKbps * 2}k`)
    if (hasAudio) args.push(`-b:a:${i}`, `${r.audioKbps}k`)
  })
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    opts.preset,
    '-crf',
    String(opts.crf),
    '-profile:v',
    'high',
    // Cuadro clave exactamente cada 4 s (sin cortes por cambio de escena): segmentos parejos y
    // alineados entre calidades, para cambiar de calidad sin saltos.
    '-sc_threshold',
    '0',
    '-force_key_frames',
    `expr:gte(t,n_forced*${HLS_SEGMENT_SECONDS})`,
  )
  if (hasAudio) args.push('-c:a', 'aac', '-ac', '2')
  args.push(
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-f',
    'hls',
    '-hls_time',
    String(HLS_SEGMENT_SECONDS),
    '-hls_playlist_type',
    'vod',
    '-hls_segment_type',
    'fmp4',
    '-hls_flags',
    'independent_segments',
    '-hls_fmp4_init_filename',
    'init.mp4',
    '-hls_segment_filename',
    path.posix.join(opts.outDir, '%v', 'seg_%03d.m4s'),
    '-master_pl_name',
    'master.m3u8',
    '-var_stream_map',
    rs.map((r, i) => `v:${i}${hasAudio ? `,a:${i}` : ''},name:${r.name}`).join(' '),
    '-progress',
    'pipe:1',
    '-nostats',
    path.posix.join(opts.outDir, '%v', 'index.m3u8'),
  )
  return args
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
}

/**
 * Convierte `input` (el `video.mp4` ya procesado, ≤ 1080p) a HLS y lo guarda junto a él.
 * Devuelve la clave de la playlist maestra.
 */
export async function createHls(
  deps: RenditionDeps,
  opts: {
    input: string
    src: Dimensions
    hasAudio: boolean
    durationSec: number
    /** Clave del `video.mp4` (el HLS queda en su carpeta). */
    videoKey: string
    work: string
    onFraction?: (f: number) => void
    /** Formato de entrada (por defecto `mov`: nuestro `video.mp4`). */
    demuxer?: string
  },
): Promise<string> {
  // Barras: ffmpeg recibe la ruta con `/` también en Windows (pruebas locales).
  const outDir = path.join(opts.work, 'hls').split(path.sep).join('/')
  await mkdir(outDir, { recursive: true })
  await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-threads',
      String(deps.env.MEDIA_FFMPEG_THREADS),
      ...hlsArgs({
        input: opts.input,
        outDir,
        renditions: hlsRenditions(opts.src),
        hasAudio: opts.hasAudio,
        preset: deps.env.MEDIA_VIDEO_PRESET,
        crf: deps.env.MEDIA_VIDEO_CRF,
        demuxer: opts.demuxer,
      }),
    ],
    {
      signal: deps.signal,
      // SEC-09: ninguna conversión ocupa el servicio indefinidamente.
      timeoutMs: videoTimeoutMs(opts.durationSec),
      onStdoutLine: (line) => {
        const f = progressFraction(line, opts.durationSec)
        if (f !== null) opts.onFraction?.(f)
      },
    },
  )
  const files = await listFiles(outDir)
  if (!files.includes('master.m3u8')) throw new Error('ffmpeg no generó la playlist maestra')
  const folder = hlsFolder(opts.videoKey)
  // La maestra al final: si algo falla a mitad, nunca queda una playlist apuntando a nada.
  const ordered = [...files.filter((f) => f !== 'master.m3u8'), 'master.m3u8']
  try {
    for (const rel of ordered) {
      const key = `${folder}/${rel}`
      await deps.storage.putFile(key, path.join(outDir, rel), contentTypeOf(key), { move: true })
    }
  } catch (err) {
    await deps.storage.deletePrefix(folder).catch(() => {})
    throw err
  }
  return `${folder}/master.m3u8`
}
