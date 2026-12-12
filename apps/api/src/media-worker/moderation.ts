import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { MediaModerationStatus } from '@inmobiliaria/contracts'
import type { Logger } from '../lib/logger'
import { run } from './tools'

/*
 * Clasificador LOCAL de contenido adulto. Ninguna foto sale del servidor.
 *
 * Modelo: Marqo/nsfw-image-detection-384 (ViT tiny 16×384, Apache-2.0, 5,7 M de parámetros,
 * 22,4 MB en ONNX fp32; 98,56 % de exactitud en el conjunto de prueba de sus autores con 20 000
 * imágenes). Conversión ONNX publicada en `KanariKanaru/nsfw-image-detection-384-onnx`
 * (verificada: los 152 tensores son idénticos bit a bit a los pesos de Marqo; SHA-256 fijo en
 * `Dockerfile.media`). Entrada RGB 384×384 reescalada sin recorte, normalizada a [-1, 1] (media y
 * desviación 0,5); salida logits [nsfw, safe] → softmax.
 *
 * Ejecución: onnxruntime-web (WebAssembly) en Node, sin binarios nativos: funciona igual en la
 * imagen Alpine (musl) del servicio `media`, donde onnxruntime-node (glibc) no carga. ~1 s por
 * imagen con 1 hilo. El modelo se carga una vez por proceso y las inferencias van en fila.
 *
 * Umbrales (configurables; todo se publica; el filtro solo avisa, salvo lo
 * adulto): ≥ MODERATION_NSFW_REJECT (0,8) → `rejected` + `blocks_publication` = se oculta esa
 * foto/video y la PROPIEDAD que la use no se publica hasta quitarla (única excepción automática,
 * con alerta); ≥ MODERATION_NSFW_REVIEW (0,4) → `approved` CON alerta (visible); menor
 * → `approved`. Sin análisis (sin modelo o cuadros ilegibles) → `approved` con alerta para la
 * plataforma. Con el entrenamiento con suavizado de etiquetas (0,1) la probabilidad del modelo
 * vive en ~[0,05, 0,95]: las 46 fotos inmobiliarias del seed dan ≤ 0,20.
 */

export const CLASSIFIER_SIZE = 384
/** Donde lo deja la imagen `media` (Dockerfile.media); se usa si la variable está vacía. */
export const DEFAULT_MODEL_PATH = '/opt/models/nsfw-384/model.onnx'

/** Probabilidad de contenido adulto (0–1) de una imagen RGB24 de 384×384. */
export interface NsfwClassifier {
  readonly name: string
  score(rgb: Uint8Array): Promise<number>
}

export interface ModerationThresholds {
  review: number
  reject: number
}

export interface ModerationVerdict {
  status: Extract<MediaModerationStatus, 'approved' | 'rejected'>
  score: number | null
  /** Aviso que ve la inmobiliaria (null = sin aviso para ella). */
  reason: string | null
  /** ¿Genera alerta para la plataforma? */
  alert: boolean
}

/** Decisión según la probabilidad (null = no se pudo analizar → publicada con alerta). */
export function decide(
  score: number | null,
  t: ModerationThresholds,
  kind: 'image' | 'video',
): ModerationVerdict {
  const video = kind === 'video'
  const what = video ? 'El video' : 'La foto'
  if (score === null || !Number.isFinite(score)) {
    // Sin análisis automático: se publica igual; la plataforma lo ve en sus alertas.
    return { status: 'approved', score: null, reason: null, alert: true }
  }
  if (score >= t.reject) {
    return {
      status: 'rejected',
      score,
      // la propiedad que lo use NO se publica hasta quitarlo o reemplazarlo.
      reason: `${what} parece contenido para adultos (desnudos o contenido sexual): la propiedad no se publica mientras ${video ? 'lo' : 'la'} tenga. ${video ? 'Quítalo o reemplázalo' : 'Quítala o reemplázala'} y se publicará sola; si es un error, escribe a soporte.`,
      alert: true,
    }
  }
  if (score >= t.review) {
    return {
      status: 'approved',
      score,
      reason: `${what} podría tener contenido para adultos. Sigue ${video ? 'publicado' : 'publicada'} y la plataforma ${video ? 'lo' : 'la'} revisará; si no es del inmueble, ${video ? 'quítalo' : 'quítala'}.`,
      alert: true,
    }
  }
  return { status: 'approved', score, reason: null, alert: false }
}

/** Tensor NCHW normalizado a [-1, 1] desde RGB24 entrelazado. */
export function toTensorData(rgb: Uint8Array, size = CLASSIFIER_SIZE): Float32Array {
  const n = size * size
  if (rgb.length !== n * 3)
    throw new Error(`Se esperaban ${n * 3} bytes RGB y llegaron ${rgb.length}`)
  const out = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    out[i] = (rgb[i * 3] as number) / 127.5 - 1
    out[n + i] = (rgb[i * 3 + 1] as number) / 127.5 - 1
    out[2 * n + i] = (rgb[i * 3 + 2] as number) / 127.5 - 1
  }
  return out
}

/** Softmax de [nsfw, safe] → probabilidad de nsfw (estable numéricamente). */
export function nsfwProbability(logits: ArrayLike<number>): number {
  const a = Number(logits[0])
  const b = Number(logits[1])
  const m = Math.max(a, b)
  const ea = Math.exp(a - m)
  return ea / (ea + Math.exp(b - m))
}

/** Segundos a muestrear de un video: `n` puntos repartidos entre el 5 % y el 95 %. */
export function sampleTimes(durationSec: number, n: number): number[] {
  if (!(durationSec > 0) || n <= 0) return [0]
  if (n === 1) return [durationSec / 2]
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(durationSec * (0.05 + (0.9 * i) / (n - 1)))
  return out.map((t) => Math.min(Math.max(0, t), Math.max(0, durationSec - 0.05)))
}

/**
 * Un cuadro como RGB24 de 384×384 (reescalado sin recorte, como en el entrenamiento). Con
 * `demuxer` la entrada es el original subido (no confiable): formato forzado y solo archivos.
 */
export async function frameRgb(
  file: string,
  opts: { atSec?: number; demuxer?: string; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Uint8Array> {
  const size = CLASSIFIER_SIZE
  const { stdoutBytes } = await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      ...(opts.demuxer ? ['-f', opts.demuxer] : []),
      ...(opts.atSec && opts.atSec > 0 ? ['-ss', opts.atSec.toFixed(2)] : []),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `scale=${size}:${size}:flags=bicubic`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { timeoutMs: opts.timeoutMs ?? 60_000, signal: opts.signal, binaryStdout: true },
  )
  const bytes = stdoutBytes ?? new Uint8Array()
  if (bytes.length !== size * size * 3) throw new Error('ffmpeg no entregó el cuadro completo')
  return bytes
}

// ------------------------------------------------------------------ modelo ONNX

type Ort = typeof import('onnxruntime-web')

/** Carpeta `ort/` junto al bundle (imagen Docker): ahí van el .wasm y su .mjs. */
function bundledWasmDir(): string | null {
  try {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ort')
    return existsSync(path.join(dir, 'ort-wasm-simd-threaded.wasm')) ? dir : null
  } catch {
    return null
  }
}

/**
 * Carga el modelo (una vez). Devuelve null si no hay archivo: el servicio sigue y todo lo nuevo
 * queda en revisión manual (se avisa en el log al arrancar).
 */
export async function loadOnnxClassifier(
  modelPath: string | undefined,
  logger: Pick<Logger, 'info' | 'warn' | 'error'>,
): Promise<NsfwClassifier | null> {
  // Variable vacía (p. ej. copiada de .env.example): la ruta de la imagen Docker.
  modelPath ||= DEFAULT_MODEL_PATH
  if (!existsSync(modelPath)) {
    logger.warn(
      { modelPath: modelPath ?? null },
      'clasificador de contenido adulto NO disponible: lo nuevo quedará en revisión manual',
    )
    return null
  }
  const started = Date.now()
  const ort: Ort = await import('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  ort.env.logLevel = 'error'
  const wasmDir = bundledWasmDir()
  if (wasmDir) ort.env.wasm.wasmPaths = pathToFileURL(`${wasmDir}${path.sep}`).href
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  const input = session.inputNames[0] ?? 'input'
  const output = session.outputNames[0] ?? 'logits'
  const { size } = await stat(modelPath)
  logger.info(
    { modelPath, bytes: size, ms: Date.now() - started },
    'clasificador de contenido adulto cargado',
  )
  let queue: Promise<unknown> = Promise.resolve()
  return {
    name: path.basename(path.dirname(modelPath)),
    score(rgb) {
      const next = queue.then(async () => {
        const tensor = new ort.Tensor('float32', toTensorData(rgb), [
          1,
          3,
          CLASSIFIER_SIZE,
          CLASSIFIER_SIZE,
        ])
        const result = await session.run({ [input]: tensor })
        const logits = result[output]?.data as ArrayLike<number> | undefined
        if (!logits || logits.length < 2) throw new Error('el modelo no devolvió logits')
        return nsfwProbability(logits)
      })
      queue = next.catch(() => {})
      return next
    },
  }
}

/** Máximo de las probabilidades de varios cuadros (null si ninguno se pudo analizar). */
export async function maxScore(
  classifier: NsfwClassifier,
  frames: (() => Promise<Uint8Array>)[],
  log?: Pick<Logger, 'warn'>,
): Promise<{ score: number | null; index: number }> {
  let best: number | null = null
  let index = -1
  for (const [i, frame] of frames.entries()) {
    try {
      const s = await classifier.score(await frame())
      if (best === null || s > best) {
        best = s
        index = i
      }
    } catch (err) {
      log?.warn({ err, frame: i }, 'no se pudo clasificar un cuadro')
    }
  }
  return { score: best, index }
}
