import { PgBoss } from 'pg-boss'
import { EnvError } from '../config/env'
import { SecretFileError } from '../config/secret-files'
import { createDb, type Tx } from '../db/client'
import { withSystem } from '../db/tenant'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../integrations/runtime'
import { createStorageFromEnv } from '../integrations/storage'
import { ensureMediaQueues } from '../jobs/media-queues'
import { createLogger } from '../lib/logger'
import { type AvatarJob, processContactAvatarJob } from './avatar'
import { processVariantsJob, scanBackfill, scanReleased } from './backfill'
import { loadMediaEnv, type MediaEnv } from './env'
import { serveHealth, startMediaHeartbeat } from './health'
import {
  type CopilotVoiceJob,
  type MessageMediaJob,
  processCopilotVoiceJob,
  processMessageMediaJob,
} from './message'
import { loadOnnxClassifier, type NsfwClassifier } from './moderation'
import { type MediaJob, processMediaJob } from './processor'
import { ffmpegHasDrawtext, processReelJob } from './reel'
import { parseReelJob } from './reel/plan'
import { ffmpegHasZscale, run } from './tools'

/*
 * Servicio `media`: consume las colas `media-image`, `media-video` y `media-message` (Bandeja) y convierte
 * fotos (libvips) y videos (ffmpeg). Además rellena las versiones livianas de lo que ya existe
 * (`media-backfill` escanea al arrancar, a diario y con `npm run media:backfill`; `media-variants`
 * genera las versiones por ancho y el HLS de cada archivo, en segundo plano). Proceso e imagen Docker SEPARADOS de la API para que
 * ffmpeg/libvips (~300 MB) no inflen la imagen de la API ni compitan con sus peticiones.
 * Comparte con la API el código (esquema, storage, colas), NO la configuración ni el rol de base:
 * entorno propio (`./env.ts`, sin secretos de la API) y rol `app_media` (migración 0130: solo
 * multimedia y las colas media-*, sin BYPASSRLS).
 * Salud: `GET /health` en MEDIA_WORKER_PORT (4300, solo red interna), con latido real de la base y
 * de pg-boss (`./health.ts`).
 */

let env: MediaEnv
try {
  env = loadMediaEnv()
} catch (err) {
  console.error(err instanceof EnvError || err instanceof SecretFileError ? err.message : err)
  process.exit(1)
}

const logger = createLogger(env, 'media')
const storage = createStorageFromEnv(env, logger)
if (!storage.configured) {
  logger.error('almacenamiento no configurado: el servicio de media no puede trabajar')
  process.exit(1)
}

for (const [cmd, args] of [
  ['ffmpeg', ['-version']],
  ['ffprobe', ['-version']],
  ['vips', ['--version']],
] as const) {
  try {
    await run(cmd, [...args], { timeoutMs: 15_000 })
  } catch (err) {
    logger.error({ err }, `falta ${cmd} en la imagen del servicio de media`)
    process.exit(1)
  }
}

const media = createDb(env.DATABASE_MEDIA_URL, { max: 4 })
const abort = new AbortController()
// Clasificador local de contenido adulto. Sin modelo: se publica todo con alerta.
let classifier: NsfwClassifier | null = null
try {
  classifier = await loadOnnxClassifier(env.MODERATION_MODEL_PATH, logger)
} catch (err) {
  logger.error({ err }, 'no se pudo cargar el clasificador de contenido adulto')
}
const deps = {
  env,
  logger,
  storage,
  // Transacción "de sistema" con el rol app_media (sin BYPASSRLS: sus políticas de 0130).
  withSystem: <T>(fn: (tx: Tx) => Promise<T>) => withSystem(media.db, fn),
  hdrTonemap: await ffmpegHasZscale(),
  classifier,
  signal: abort.signal,
}

// Solo consume y encola: el esquema de pg-boss lo crea y migra la API (app_admin, su dueño), que
// también hace el mantenimiento y dispara los cron (`schedule` de abajo solo registra el de media).
const boss = new PgBoss({
  connectionString: env.DATABASE_MEDIA_URL,
  schema: 'pgboss',
  createSchema: false,
  migrate: false,
  supervise: false,
  schedule: false,
  max: 3,
  application_name: 'inmobiliaria-media',
})
boss.on('error', (err: unknown) => logger.error({ err }, 'pg-boss'))
await boss.start()
await ensureMediaQueues(boss)

const handle = async (jobs: { data: Record<string, unknown> }[]) => {
  for (const job of jobs) {
    const data = job.data as Partial<MediaJob>
    if (typeof data.mediaId !== 'string' || typeof data.tenantId !== 'string') continue
    await processMediaJob(deps, { mediaId: data.mediaId, tenantId: data.tenantId })
  }
}
await boss.work(MEDIA_JOB_NAMES.image, { localConcurrency: env.MEDIA_IMAGE_CONCURRENCY }, handle)
await boss.work(MEDIA_JOB_NAMES.video, { localConcurrency: env.MEDIA_VIDEO_CONCURRENCY }, handle)
// multimedia de la Bandeja (fotos, audios, notas de voz y videos de las conversaciones).
await boss.work(
  MEDIA_JOB_NAMES.message,
  { localConcurrency: env.MEDIA_IMAGE_CONCURRENCY },
  async (jobs: { data: Record<string, unknown> }[]) => {
    for (const job of jobs) {
      const data = job.data as Partial<MessageMediaJob & CopilotVoiceJob>
      if (typeof data.tenantId !== 'string') continue
      // nota de voz del copiloto (solo versión AAC, sin fila en `messages`).
      if (typeof data.key === 'string') {
        await processCopilotVoiceJob(deps, { tenantId: data.tenantId, key: data.key })
        continue
      }
      if (typeof data.messageId !== 'string') continue
      await processMessageMediaJob(deps, { messageId: data.messageId, tenantId: data.tenantId })
    }
  },
)

// fotos de perfil de los contactos (una a la vez: < 1 s cada una con libvips).
await boss.work(
  MEDIA_JOB_NAMES.avatar,
  { localConcurrency: 1 },
  async (jobs: { data: Record<string, unknown> }[]) => {
    for (const job of jobs) {
      const data = job.data as Partial<AvatarJob>
      if (
        typeof data.tenantId !== 'string' ||
        typeof data.leadId !== 'string' ||
        typeof data.hash !== 'string'
      ) {
        continue
      }
      await processContactAvatarJob(deps, {
        tenantId: data.tenantId,
        leadId: data.leadId,
        hash: data.hash,
      })
    }
  },
)

// video para estados / reels del copiloto (uno a la vez: usa todos los núcleos un momento).
// Al terminar (o fallar) avisa a la API por `copilot-video-done`, que lo envía al chat.
const reelDeps = {
  env,
  logger,
  storage,
  signal: abort.signal,
  fontsDir: env.MEDIA_FONTS_DIR ?? null,
  drawtext: await ffmpegHasDrawtext(),
}
if (!reelDeps.drawtext)
  logger.warn('ffmpeg sin drawtext: los videos del copiloto saldrán sin textos')
await boss.work(
  MEDIA_JOB_NAMES.copilotVideo,
  { localConcurrency: env.MEDIA_VIDEO_CONCURRENCY },
  async (jobs: { data: Record<string, unknown> }[]) => {
    for (const job of jobs) {
      const reel = parseReelJob(job.data)
      if (!reel) {
        logger.warn('trabajo de video del copiloto inválido: se descarta')
        continue
      }
      const result = await processReelJob(reelDeps, reel)
      await boss.send(JOB_NAMES.copilotVideoDone, { ...result })
    }
  },
)

// ------------------------------------------------------------------ relleno
await boss.work(
  MEDIA_JOB_NAMES.variants,
  // Lotes de 4 y sin pausa mientras haya cola (cada foto tarda < 1 s; sin lotes, el sondeo
  // cada 2 s de pg-boss sería el cuello de botella).
  { localConcurrency: env.MEDIA_BACKFILL_CONCURRENCY, batchSize: 4, burstWhenBatchFull: true },
  async (jobs: { data: Record<string, unknown> }[]) => {
    for (const job of jobs) {
      const data = job.data as Partial<MediaJob>
      if (typeof data.mediaId !== 'string' || typeof data.tenantId !== 'string') continue
      await processVariantsJob(deps, { mediaId: data.mediaId, tenantId: data.tenantId })
    }
  },
)
await boss.work(MEDIA_JOB_NAMES.backfill, { localConcurrency: 1 }, async () => {
  // lo que la migración liberó de la antigua revisión se procesa de nuevo (sin clasificar).
  for (const j of await scanReleased(deps)) {
    await boss.send(
      j.kind === 'video' ? MEDIA_JOB_NAMES.video : MEDIA_JOB_NAMES.image,
      { mediaId: j.mediaId, tenantId: j.tenantId },
      { singletonKey: j.mediaId },
    )
  }
  const result = await scanBackfill(deps)
  for (const j of result.jobs) {
    await boss.send(
      MEDIA_JOB_NAMES.variants,
      { mediaId: j.mediaId, tenantId: j.tenantId },
      // Un trabajo en cola por archivo; las fotos (rápidas) antes que los videos.
      { singletonKey: j.mediaId, priority: j.kind === 'image' ? 10 : 0 },
    )
  }
  if (result.more) await boss.send(MEDIA_JOB_NAMES.backfill, {}, { startAfter: 60 })
  logger.info(
    { registered: result.registered, skipped: result.skipped, queued: result.jobs.length },
    'relleno de versiones livianas encolado',
  )
})
await boss.schedule(MEDIA_JOB_NAMES.backfill, '30 4 * * *', {}, { tz: 'UTC' })
// Al arrancar (fotos del seed recién copiadas, archivos de antes de las versiones livianas).
await boss.send(MEDIA_JOB_NAMES.backfill, {}, { startAfter: 20 })

const heartbeat = startMediaHeartbeat({
  db: media,
  boss,
  logger,
  intervalMs: env.MEDIA_HEALTH_INTERVAL_MS,
})
const health = serveHealth(heartbeat, env.MEDIA_WORKER_PORT)
logger.info(
  {
    imageConcurrency: env.MEDIA_IMAGE_CONCURRENCY,
    videoConcurrency: env.MEDIA_VIDEO_CONCURRENCY,
    hdrTonemap: deps.hdrTonemap,
    classifier: classifier?.name ?? null,
  },
  'servicio de media escuchando colas',
)

const shutdown = async (signal: string) => {
  logger.info(`${signal} recibido, cerrando servicio de media`)
  // Los trabajos en curso se cancelan; pg-boss los reintenta al vencer (los archivos quedan
  // `processing` hasta entonces).
  abort.abort()
  heartbeat.stop()
  health.close()
  await boss.stop({ graceful: true, timeout: 15_000 }).catch(() => {})
  await media.close().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
