import { copyFile, mkdtemp, open, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { WorkerDeps } from '../processor/common'
import { MediaError, run } from '../tools'
import { type ReelFonts, reelCommand } from './filter'
import { photoDemuxer, REEL, type ReelJob } from './plan'

/*
 * Arma el video para estados / reels del copiloto (cola `media-copilot-video`) y avisa el
 * resultado por `copilot-video-done` (lo consume la API, que lo envía al chat). Lee solo las fotos y
 * el logo por su clave (nada de la base: el trabajo ya trae los textos) y escribe el MP4 en la
 * carpeta privada del chat. Una falla del archivo (sin fotos legibles, ffmpeg) se avisa con un
 * motivo claro; una caída del proceso la reintenta pg-boss y, si no hay aviso, la API vence el
 * pedido a los 20 minutos (`video-delivery.ts`).
 */

export type ReelDeps = Pick<WorkerDeps, 'env' | 'logger' | 'storage' | 'signal'> & {
  /** Carpeta con las fuentes Plus Jakarta Sans (null = sin textos). */
  fontsDir: string | null
  /** ¿El ffmpeg instalado trae `drawtext` (libfreetype + libharfbuzz)? */
  drawtext: boolean
}

export interface ReelResult {
  videoId: string
  tenantId: string
  ok: boolean
  sizeBytes?: number
  durationMs?: number
  /** Motivo para la persona (sin detalles internos). */
  error?: string
}

/** Archivos de la familia Plus Jakarta Sans (OFL 1.1) que trae la imagen del servicio. */
export const FONT_FILES = {
  bold: 'PlusJakartaSans-Bold.ttf',
  semibold: 'PlusJakartaSans-SemiBold.ttf',
  extrabold: 'PlusJakartaSans-ExtraBold.ttf',
} as const

/** ¿El ffmpeg instalado trae `drawtext`? (la imagen de `media` lo compila con freetype+harfbuzz). */
export async function ffmpegHasDrawtext(): Promise<boolean> {
  try {
    const { stdout } = await run('ffmpeg', ['-hide_banner', '-filters'], { timeoutMs: 15_000 })
    return /\bdrawtext\b/.test(stdout)
  } catch {
    return false
  }
}

async function head(file: string): Promise<Uint8Array> {
  const fh = await open(file, 'r')
  try {
    const buf = new Uint8Array(64)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

/** Copia `key` a `work/<name>` y devuelve su demuxer forzado (null = no sirve). */
async function fetchImage(deps: ReelDeps, key: string, work: string, name: string) {
  const local = await deps.storage.toLocalFile(key, work).catch(() => null)
  if (!local) return null
  try {
    const demuxer = photoDemuxer(await head(local.path))
    if (!demuxer) return null
    await copyFile(local.path, path.join(work, name))
    return demuxer
  } finally {
    await local.cleanup()
  }
}

/** Fuentes copiadas a la carpeta del trabajo (rutas relativas en el filtro); null = sin textos. */
async function copyFonts(deps: ReelDeps, work: string): Promise<ReelFonts | null> {
  if (!deps.drawtext || !deps.fontsDir) return null
  const have = new Set(await readdir(deps.fontsDir).catch(() => [] as string[]))
  if (!Object.values(FONT_FILES).every((f) => have.has(f))) return null
  const out: Record<string, string> = {}
  for (const [k, file] of Object.entries(FONT_FILES)) {
    await copyFile(path.join(deps.fontsDir, file), path.join(work, `${k}.ttf`))
    out[k] = `${k}.ttf`
  }
  return out as unknown as ReelFonts
}

/** Arma el video en `work/out.mp4` (sin subirlo). Exportada para la prueba con ffmpeg real. */
export async function renderReel(deps: ReelDeps, job: ReelJob, work: string) {
  const photos: string[] = []
  for (const key of job.photos) {
    const demuxer = await fetchImage(deps, key, work, `p${photos.length}`)
    if (demuxer) photos.push(demuxer)
  }
  if (!photos.length) {
    throw new MediaError('No pude leer las fotos de la publicación para armar el video.')
  }
  const logo = job.logo ? await fetchImage(deps, job.logo, work, 'logo') : null
  const fonts = await copyFonts(deps, work)
  if (!fonts)
    deps.logger.warn(
      { videoId: job.videoId },
      'video del copiloto sin textos (faltan drawtext o las fuentes)',
    )
  const out = path.join(work, 'out.mp4')
  for (const rateFactor of [1, 0.7]) {
    const cmd = reelCommand({
      photos,
      logo,
      seconds: job.seconds,
      texts: job.texts,
      fonts,
      preset: deps.env.MEDIA_VIDEO_PRESET,
      crf: deps.env.MEDIA_VIDEO_CRF,
      threads: deps.env.MEDIA_FFMPEG_THREADS,
      rateFactor,
    })
    for (const f of cmd.textFiles) await writeFile(path.join(work, f.name), f.content, 'utf8')
    try {
      // Tope: 8 fotos a 1080×1920 con movimiento ≈ 15–60 s de CPU; 6 min deja margen en un VPS ocupado.
      await run('ffmpeg', cmd.args, { cwd: work, timeoutMs: 6 * 60_000, signal: deps.signal })
    } catch (err) {
      // Apagado del servicio: no es una falla del video (pg-boss lo reintenta al vencer).
      if (deps.signal?.aborted) throw err
      throw new MediaError('El servicio de video no pudo armarlo.', String(err))
    }
    const size = (await stat(out)).size
    if (size <= REEL.targetBytes) {
      return { path: out, sizeBytes: size, durationMs: job.seconds * 1000, texts: Boolean(fonts) }
    }
  }
  throw new MediaError('El video quedó más pesado de lo que acepta WhatsApp; pídelo más corto.')
}

/** Trabajo completo: arma, guarda en la carpeta privada del chat y devuelve el resultado. */
export async function processReelJob(deps: ReelDeps, job: ReelJob): Promise<ReelResult> {
  const base = { videoId: job.videoId, tenantId: job.tenantId }
  const work = await mkdtemp(path.join(deps.env.MEDIA_TMP_DIR ?? tmpdir(), 'reel-'))
  try {
    const video = await renderReel(deps, job, work)
    await deps.storage.putFile(job.output, video.path, 'video/mp4', { move: true })
    return { ...base, ok: true, sizeBytes: video.sizeBytes, durationMs: video.durationMs }
  } catch (err) {
    if (!(err instanceof MediaError)) throw err
    deps.logger.warn(
      { err: err.message, detail: err.detail?.slice(-600), videoId: job.videoId },
      'video del copiloto no salió',
    )
    return { ...base, ok: false, error: err.message }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
