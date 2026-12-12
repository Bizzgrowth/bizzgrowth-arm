import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { parseRate } from './limits'

/*
 * Ejecución de ffmpeg/ffprobe/libvips como procesos hijos (sin shell: los argumentos van como
 * arreglo, sin riesgo de inyección por nombres de archivo). Salida de error recortada para logs.
 * libvips corre con `VIPS_BLOCK_UNTRUSTED=1` (bloquea los cargadores marcados como no seguros
 * para entradas de terceros) y ffprobe/ffmpeg sobre el original con formato forzado y solo
 * protocolos locales (SEC-08, ver `limits.ts`).
 */

/** Falla del archivo (dañado, formato raro): se marca `failed` con este mensaje, sin reintentar. */
export class MediaError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message)
    this.name = 'MediaError'
  }
}

export interface RunOptions {
  timeoutMs?: number
  /** Cada línea de la salida estándar (progreso de ffmpeg). */
  onStdoutLine?: (line: string) => void
  /** Guarda la salida estándar como bytes (cuadros crudos de ffmpeg) en `stdoutBytes`. */
  binaryStdout?: boolean
  signal?: AbortSignal
  /** Carpeta de trabajo (el video del copiloto usa rutas RELATIVAS en el filtro de ffmpeg). */
  cwd?: string
}

export interface RunResult {
  stdout: string
  stderr: string
  stdoutBytes?: Uint8Array
}

/** Tope de la salida binaria (un cuadro RGB de 384×384 ocupa 432 KB). */
const MAX_BINARY_STDOUT = 8 * 1024 * 1024

/** Entorno de los procesos hijos: libvips sin cargadores no seguros. */
const childEnv = (cmd: string): NodeJS.ProcessEnv =>
  cmd.startsWith('vips') ? { ...process.env, VIPS_BLOCK_UNTRUSTED: '1' } : process.env

const TAIL = 4000

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  // Trabajo ya cancelado o vencido (plazo del trabajo, SEC-09): ni siquiera se lanza.
  if (opts.signal?.aborted) return Promise.reject(new Error(`${cmd} cancelado`))
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv(cmd),
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
    })
    let stdout = ''
    let stderr = ''
    const chunks: Buffer[] = []
    let binaryBytes = 0
    let settled = false
    const finish = (err: Error | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else
        resolve({
          stdout,
          stderr,
          ...(opts.binaryStdout ? { stdoutBytes: new Uint8Array(Buffer.concat(chunks)) } : {}),
        })
    }
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill('SIGKILL')
          finish(new Error(`${cmd} superó el tiempo máximo (${opts.timeoutMs} ms)`))
        }, opts.timeoutMs)
      : undefined
    const onAbort = () => {
      child.kill('SIGTERM')
      finish(new Error(`${cmd} cancelado`))
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    if (opts.binaryStdout) {
      child.stdout.on('data', (d: Buffer) => {
        binaryBytes += d.length
        if (binaryBytes > MAX_BINARY_STDOUT) {
          child.kill('SIGKILL')
          finish(new Error(`${cmd} devolvió más datos de los esperados`))
          return
        }
        chunks.push(d)
      })
    } else if (opts.onStdoutLine) {
      const rl = createInterface({ input: child.stdout })
      rl.on('line', (line) => opts.onStdoutLine?.(line))
    } else {
      child.stdout.on('data', (d: Buffer) => {
        stdout += d.toString()
      })
    }
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-TAIL)
    })
    child.on('error', (err) => finish(err))
    child.on('close', (code) => {
      if (code === 0) finish(null)
      else {
        const e = new Error(`${cmd} terminó con código ${code}: ${stderr.trim().slice(-800)}`)
        finish(e)
      }
    })
  })
}

// ------------------------------------------------------------------ ffprobe

export interface ProbeResult {
  durationSec: number
  width: number
  height: number
  rotation: number
  hasAudio: boolean
  videoCodec: string
  colorTransfer?: string
  /** Cuadros por segundo (promedio o nominal); null si el contenedor no lo dice. */
  fps: number | null
}

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  color_transfer?: string
  duration?: string
  avg_frame_rate?: string
  r_frame_rate?: string
  disposition?: { attached_pic?: number }
  tags?: { rotate?: string }
  side_data_list?: { rotation?: number | string }[]
}

interface FfprobeOutput {
  format?: { duration?: string }
  streams?: FfprobeStream[]
}

/**
 * Lee duración, resolución, rotación y pistas. `demuxer` (de `sniffContainer`) FUERZA el formato
 * del original y solo se permiten archivos locales (SEC-08): una lista HLS/concat disfrazada no
 * se interpreta como tal.
 */
export async function ffprobe(
  file: string,
  opts: { demuxer?: string; signal?: AbortSignal } = {},
): Promise<ProbeResult> {
  let out: RunResult
  try {
    out = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        ...(opts.demuxer ? ['-f', opts.demuxer] : []),
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        file,
      ],
      { timeoutMs: 60_000, signal: opts.signal },
    )
  } catch (err) {
    throw new MediaError(
      'No se pudo leer el video: el archivo está dañado o no es un video',
      String(err),
    )
  }
  const json = JSON.parse(out.stdout || '{}') as FfprobeOutput
  const streams = json.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!video?.width || !video.height)
    throw new MediaError('El archivo no contiene una pista de video')
  const durationSec = Number(json.format?.duration ?? video.duration ?? 0)
  if (!(durationSec > 0)) throw new MediaError('No se pudo determinar la duración del video')
  const sideRotation = video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation
  const rotation = Number(sideRotation ?? video.tags?.rotate ?? 0) || 0
  return {
    durationSec,
    width: video.width,
    height: video.height,
    rotation,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    videoCodec: video.codec_name ?? 'desconocido',
    colorTransfer: video.color_transfer,
    fps: parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate),
  }
}

/** ¿El ffmpeg instalado trae `zscale` (libzimg) para mapear HDR a SDR? */
export async function ffmpegHasZscale(): Promise<boolean> {
  try {
    const { stdout } = await run('ffmpeg', ['-hide_banner', '-filters'], { timeoutMs: 15_000 })
    return /\bzscale\b/.test(stdout) && /\btonemap\b/.test(stdout)
  } catch {
    return false
  }
}

// ------------------------------------------------------------------ libvips

export async function vipsDimensions(file: string): Promise<{ width: number; height: number }> {
  const field = async (f: string) => {
    const { stdout } = await run('vipsheader', ['-f', f, file], { timeoutMs: 30_000 })
    return Number(stdout.trim())
  }
  return { width: await field('width'), height: await field('height') }
}

/** Páginas/cuadros (GIF animado > 1). */
export async function vipsPages(file: string): Promise<number> {
  try {
    const { stdout } = await run('vipsheader', ['-f', 'n-pages', file], { timeoutMs: 30_000 })
    return Number(stdout.trim()) || 1
  } catch {
    return 1
  }
}
