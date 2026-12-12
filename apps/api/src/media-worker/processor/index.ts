import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { propertyMedia } from '../../db/schema'
import { sniffContainer } from '../limits'
import { hlsFolderOf } from '../renditions'
import { MediaError } from '../tools'
import {
  limitsOf,
  MAX_ATTEMPTS,
  type MediaJob,
  progressReporter,
  update,
  type WorkerDeps,
} from './common'
import { processImage } from './image'
import { processVideo } from './video'

export { type MediaJob, quarantineKeyOf, type WorkerDeps } from './common'

/*
 * Procesamiento de un archivo de `property_media` (lo ejecuta el servicio `media`).
 *  Foto  → image.webp (≤ 2560 px, orientación EXIF aplicada, sin EXIF/GPS) + thumb.webp (640 px)
 *          + versiones por ancho image-320/640/1280.webp (srcset). GIF animado se conserva
 *          animado (WebP animado). Entradas: JPEG, PNG, WebP, GIF, HEIC/HEIF, AVIF y TIFF
 *          con libvips; BMP pasa antes por ffmpeg a PNG (libvips no lo abre sin ImageMagick).
 *          Las salidas nunca llevan EXIF/XMP/IPTC (solo ICC) y vuelven a codificarse siempre:
 *          lo que un original esconda detrás de la imagen (HTML, ZIP, PDF) no llega a lo público.
 *  Video → video.mp4 (H.264 High + AAC, ≤ 1080p, ≤ 60 fps, `+faststart`, sin metadatos/GPS,
 *          HDR → SDR) + HLS adaptativo (360–1080p, `hls-<id>/master.m3u8`) + poster.webp (y sus
 *          versiones por ancho) + thumb.webp + whatsapp.mp4 (≤ 16 MB si se puede).
 * Errores del archivo → `failed` con mensaje en español (sin reintento). Errores de
 * infraestructura → se relanzan para que pg-boss reintente (máx. 3 intentos en total).
 *
 * Seguridad (SEC-08/09): el original se identifica por su firma real (`sniffContainer`) y debe
 * coincidir con el tipo registrado; ffprobe/ffmpeg lo abren con el formato FORZADO y solo
 * protocolos locales; fotos de más de N megapíxeles (por la cabecera, antes de decodificar) y
 * videos demasiado largos, grandes o con demasiados cuadros se rechazan; cada conversión y el
 * trabajo completo tienen tiempo máximo.
 *
 * Moderación: ANTES de generar las versiones públicas se clasifica la miniatura (fotos;
 * hasta 4 cuadros más en GIF/WebP animados) o N cuadros del video con el clasificador local
 * (`moderation.ts`). todo se publica salvo el contenido adulto de ALTA confianza
 * (`rejected`; con `blocks_publication`, así que la base deja `blocked` toda propiedad que
 * lo use hasta que lo quiten): de ese archivo NO se crea nada público, solo una vista previa en
 * `<tenant>/quarantine/<id>/preview.webp` (la API la sirve con sesión), y se conserva el original
 * hasta que la plataforma lo revise (si fue un error lo vuelve a mostrar: se encola y se procesa
 * sin clasificar; si confirma, se borra). Confianza media o sin análisis → publicado con alerta.
 */

// ------------------------------------------------------------------ trabajo

/** Plazo del trabajo completo: aborta los procesos hijos al vencer (SEC-09). */
export function jobDeadline(parent: AbortSignal | undefined, initialMs: number) {
  const ctrl = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, ms)
    timer.unref?.()
  }
  const onParent = () => ctrl.abort()
  if (parent?.aborted) ctrl.abort()
  else parent?.addEventListener('abort', onParent, { once: true })
  arm(initialMs)
  return {
    signal: ctrl.signal,
    extend: arm,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onParent)
    },
  }
}

/** Procesa un archivo. Devuelve el estado final (o `skipped` si ya no aplica). */
export async function processMediaJob(
  deps: WorkerDeps,
  job: MediaJob,
): Promise<'ready' | 'failed' | 'skipped'> {
  const log = deps.logger.child({ mediaId: job.mediaId, tenantId: job.tenantId })
  // Reclama el trabajo: suma un intento (sobrevive a caídas del proceso).
  const row = await deps.withSystem(async (tx) => {
    const [r] = await tx
      .update(propertyMedia)
      .set({ attempts: sql`${propertyMedia.attempts} + 1` })
      .where(
        and(
          eq(propertyMedia.id, job.mediaId),
          eq(propertyMedia.tenantId, job.tenantId),
          eq(propertyMedia.status, 'processing'),
        ),
      )
      .returning()
    return r
  })
  if (!row) return 'skipped'
  if (!row.sourceKey) {
    await update(deps, row, {
      status: 'failed',
      error: 'Falta el archivo original: vuelve a subirlo',
    })
    return 'failed'
  }
  if (row.attempts > MAX_ATTEMPTS) {
    await update(deps, row, {
      status: 'failed',
      error: 'No se pudo procesar el archivo tras varios intentos',
    })
    return 'failed'
  }

  const tmpRoot = deps.env.MEDIA_TMP_DIR || tmpdir()
  await mkdir(tmpRoot, { recursive: true })
  const work = await mkdtemp(path.join(tmpRoot, 'media-'))
  const reporter = progressReporter(deps, row)
  const started = Date.now()
  const deadline = jobDeadline(deps.signal, limitsOf(deps).MEDIA_IMAGE_TIMEOUT_MS)
  const jobDeps: WorkerDeps = { ...deps, signal: deadline.signal }
  let source: { path: string; cleanup(): Promise<void> } | null = null
  try {
    // SEC-08: el contenido real debe ser del tipo registrado (no se confía en la extensión).
    const head = await deps.storage.readHead(row.sourceKey, 4096)
    const sniff = head ? sniffContainer(head) : null
    if (!sniff || sniff.kind !== row.kind) {
      throw new MediaError('El contenido del archivo no corresponde a una foto o video válido')
    }
    source = await deps.storage.toLocalFile(row.sourceKey, work)
    const result =
      sniff.kind === 'video'
        ? await processVideo(
            jobDeps,
            row,
            source.path,
            work,
            reporter.report,
            sniff.demuxer,
            deadline.extend,
          )
        : await processImage(jobDeps, row, source.path, work, sniff.format)
    await reporter.flush()
    const { keepSource, ...columns } = result
    const saved = await update(deps, row, {
      ...columns,
      status: 'ready',
      progress: 100,
      error: null,
      sourceKey: keepSource ? row.sourceKey : null,
      processedAt: new Date(),
    })
    if (!saved) {
      // Lo descartaron mientras se procesaba: se borran las versiones recién creadas.
      const keys = [
        result.storageKey,
        result.thumbKey,
        result.posterKey,
        result.whatsappKey,
        ...result.variants.map((v) => v.key),
      ]
      await Promise.allSettled([
        ...keys.filter((k): k is string => !!k).map((k) => deps.storage.delete(k)),
        ...(result.hlsKey ? [deps.storage.deletePrefix(hlsFolderOf(result.hlsKey))] : []),
      ])
      return 'skipped'
    }
    if (!keepSource) await deps.storage.delete(row.sourceKey).catch(() => {})
    // Vuelta a mostrar: la vista previa privada ya no sirve.
    const oldPreview = row.thumbKey
    if (oldPreview?.startsWith(`${row.tenantId}/quarantine/`) && oldPreview !== result.thumbKey) {
      await deps.storage.delete(oldPreview).catch(() => {})
    }
    log.info(
      {
        kind: row.kind,
        ms: Date.now() - started,
        inBytes: row.sizeBytes,
        outBytes: result.outputBytes,
        moderation: result.moderationStatus,
        score: result.moderationScore,
      },
      'multimedia procesada',
    )
    return 'ready'
  } catch (err) {
    await reporter.flush()
    if (deadline.timedOut() && !deps.signal?.aborted) {
      log.warn({ ms: Date.now() - started }, 'procesamiento de multimedia superó el tiempo máximo')
      await update(deps, row, {
        status: 'failed',
        error: 'El archivo tardó demasiado en procesarse: súbelo en menor resolución o duración',
      })
      return 'failed'
    }
    if (err instanceof MediaError) {
      log.warn({ err: err.detail ?? err.message }, 'archivo de multimedia inválido')
      await update(deps, row, { status: 'failed', error: err.message })
      return 'failed'
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      log.error({ err }, 'procesamiento de multimedia agotó los intentos')
      await update(deps, row, {
        status: 'failed',
        error: 'No se pudo procesar el archivo. Intenta de nuevo más tarde',
      })
      return 'failed'
    }
    throw err
  } finally {
    deadline.dispose()
    await source?.cleanup().catch(() => {})
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}
