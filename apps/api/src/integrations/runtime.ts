import type { Env } from '../config/env'
import type { Logger } from '../lib/logger'
import { targetPolicyFromEnv } from '../modules/webhooks-out/ssrf'
import { type AiClient, createAiClient } from './ai/client'
import type { HttpFetch } from './http'
import {
  checkMediaUrl,
  type MediaScope,
  type MediaUrlCheck,
  readStorageKey,
  safeDownload,
} from './runtime-media'
import type { StorageService } from './storage'
import type { VoiceAgentProvider } from './voice/types'
import { createProviderFactory, type ProviderFactory } from './whatsapp/registry'

/*
 * Runtime de integraciones: lo que comparten webhooks, pipeline, bot-gateway y jobs.
 * Todo es inyectable (pruebas): `fetch` (HTTP simulado), reloj, cliente de IA, fábrica de
 * proveedores de WhatsApp, cola de trabajos y `sleep` (esperas de reintento).
 */

export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }

/** Nombres de las colas (pg-boss). */
export const JOB_NAMES = {
  inbound: 'whatsapp-inbound',
  reply: 'whatsapp-reply',
  outbox: 'outbox-dispatch',
  retryPending: 'retry-pending-messages',
  reminders: 'appointment-reminders',
  /** "¿se realizó la visita?" al asesor (no-show), una vez por cita. */
  visitOutcome: 'appointment-visit-outcome',
  autoDespause: 'bot-auto-despause',
  unanswered: 'unanswered-conversations',
  /** reintenta UNA vez el turno perdido de un mensaje del cliente y, si vuelve a fallar, avisa. */
  replyWatchdog: 'reply-watchdog',
  expireApprovals: 'expire-pending-approvals',
  staleConversations: 'stale-conversations',
  cleanup: 'maintenance-cleanup',
  mediaCleanup: 'media-cleanup',
  /** Revisión del texto de una propiedad con el servicio de IA (sin IA no se encola). */
  moderationText: 'moderation-text',
  /** Renovación del token de Instagram (60 días) antes de que venza. */
  instagramTokenRefresh: 'instagram-token-refresh',
  /**
   * sincroniza UNA propiedad o propietario con Wasi/Notion (política `stately` por
   * `tenant:entidad:id` = debounce; reintentos de pg-boss en fallos transitorios).
   */
  externalSync: 'external-sync',
  /** procesa UNA importación masiva confirmada (por lotes; una a la vez por inmobiliaria). */
  dataImport: 'data-import',
  /** avisa al equipo lo acumulado de las fallas de la IA cuando se cumple su ventana. */
  aiFailureAlerts: 'ai-failure-alerts',
  /** consulta y guarda la foto de perfil de UN contacto (deduplicado por contacto). */
  contactAvatar: 'contact-avatar',
  /** barrido diario de carpetas de fotos de perfil cuyo lead ya no existe. */
  contactAvatarSweep: 'contact-avatar-sweep',
  /** vigila que las líneas por QR sigan RECIBIENDO (reinicia y avisa si no). */
  receptionWatch: 'whatsapp-reception-watch',
  // perro guardián de la vigilancia del servidor (avisa si vigilar.sh deja de reportar).
  infraWatch: 'infra-alerts-watch',
  /** avisa en el chat del copiloto las fotos que la moderación marcó como inadecuadas. */
  copilotPhotoResults: 'copilot-photo-results',
  /** resuelve el LID propio de la línea en un grupo con el tema copiloto (una vez). */
  copilotSelfLid: 'copilot-self-lid',
  /** avisa a IndexNow (Bing y otros) de las URL públicas que cambiaron (si está activo). */
  seoIndexNow: 'seo-indexnow',
  /** reanuda las pausas del antiabuso con el enfriamiento vencido y contesta lo pendiente. */
  abuseCooldown: 'abuse-cooldown',
  /** resumen diario al equipo (a su hora local) y alertas de cliente caliente. */
  teamReports: 'team-reports',
  /**
   * el servicio `media` terminó (o no pudo) un video del copiloto: la API lo envía al chat.
   * Es la ÚNICA cola fuera de `media-*` en la que `media` puede encolar (solo `{videoId, tenantId,
   * ok, …}`, sin datos de clientes; ver `jobs/media-access.ts`).
   */
  copilotVideoDone: 'copilot-video-done',
  /**
   * aviso al cliente de un cambio en su cita hecho fuera de la franja de la Ley 2300: se
   * REPROGRAMA para la siguiente hora permitida (trabajo diferido, `startAfter`), no se descarta.
   */
  clientNoticeDeferred: 'client-notice-deferred',
} as const
export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES]

/**
 * Colas de procesamiento de multimedia. Las CONSUME el servicio `media` (ffmpeg + libvips,
 * `src/media-worker`), nunca la API: la API solo encola. Fotos y videos van en colas separadas
 * para que una foto no espere detrás de un video largo.
 */
export const MEDIA_JOB_NAMES = {
  image: 'media-image',
  video: 'media-video',
  /** Versiones por ancho y HLS de un archivo ya listo (relleno de lo existente). */
  variants: 'media-variants',
  /** Escaneo del relleno: fotos del seed/heredadas sin registro y archivos sin versiones. */
  backfill: 'media-backfill',
  /** multimedia de la Bandeja (vista previa HEIC, audio AAC, onda, póster, nota de voz). */
  message: 'media-message',
  /** foto de perfil de un contacto (miniatura 128 px y grande ≤ 640 px en WebP). */
  avatar: 'media-avatar',
  /** video 9:16 para estados / reels con las fotos y los datos de una publicación. */
  copilotVideo: 'media-copilot-video',
} as const
export type MediaJobName = (typeof MEDIA_JOB_NAMES)[keyof typeof MEDIA_JOB_NAMES]
/** Cualquier cola a la que la API puede enviar. */
export type QueueName = JobName | MediaJobName

export interface SendJobOptions {
  /** Retraso antes de ejecutar (s). */
  startAfterSeconds?: number
  /** Un solo trabajo pendiente por clave (p. ej. `tenant:teléfono`). */
  singletonKey?: string
}

export type JobHandler = (data: Record<string, unknown>) => Promise<void>

export interface JobQueue {
  readonly kind: 'memory' | 'pgboss'
  send(name: QueueName, data: Record<string, unknown>, opts?: SendJobOptions): Promise<void>
}

/**
 * Cola en memoria: sin pg-boss (JOBS_ENABLED=false) ejecuta en el mismo proceso con
 * `setTimeout`; en pruebas (`autoRun: false`) acumula los trabajos y `runAll()` los ejecuta.
 */
export interface MemoryQueue extends JobQueue {
  readonly kind: 'memory'
  register(name: QueueName, handler: JobHandler): void
  pending: { name: QueueName; data: Record<string, unknown>; opts: SendJobOptions }[]
  /** Descarta los pendientes (pruebas). */
  clear(): void
  /** Ejecuta los pendientes (y los que estos encolen) hasta vaciar o `maxRounds`. */
  runAll(filter?: (name: QueueName) => boolean, maxRounds?: number): Promise<number>
}

export function createMemoryQueue(opts: { autoRun: boolean; logger?: Logger }): MemoryQueue {
  const handlers = new Map<QueueName, JobHandler>()
  const pending: MemoryQueue['pending'] = []
  const singletons = new Set<string>()

  const exec = async (name: QueueName, data: Record<string, unknown>) => {
    const h = handlers.get(name)
    if (!h) return
    try {
      await h(data)
    } catch (err) {
      opts.logger?.error({ err, job: name }, 'trabajo en memoria falló')
      throw err
    }
  }

  const queue: MemoryQueue = {
    kind: 'memory',
    pending,
    register(name, handler) {
      handlers.set(name, handler)
    },
    clear() {
      pending.splice(0, pending.length)
      singletons.clear()
    },
    async send(name, data, o = {}) {
      const key = o.singletonKey ? `${name}:${o.singletonKey}` : null
      if (key && singletons.has(key)) return
      if (key) singletons.add(key)
      if (!opts.autoRun) {
        pending.push({ name, data, opts: o })
        return
      }
      setTimeout(
        () => {
          if (key) singletons.delete(key)
          exec(name, data).catch(() => {})
        },
        (o.startAfterSeconds ?? 0) * 1000,
      ).unref?.()
    },
    async runAll(filter, maxRounds = 20) {
      let ran = 0
      for (let round = 0; round < maxRounds; round++) {
        const batch = pending.filter((j) => !filter || filter(j.name))
        if (batch.length === 0) break
        for (const job of batch) pending.splice(pending.indexOf(job), 1)
        for (const job of batch) {
          if (job.opts.singletonKey) singletons.delete(`${job.name}:${job.opts.singletonKey}`)
          await exec(job.name, job.data)
          ran++
        }
      }
      return ran
    },
  }
  return queue
}

export interface IntegrationsRuntime {
  fetch: HttpFetch
  clock: Clock
  ai: AiClient
  providers: ProviderFactory
  /** Cola activa (memoria hasta que `startJobs` la reemplaza por pg-boss). */
  queue: JobQueue
  sleep(ms: number): Promise<void>
  /**
   * Bytes de un archivo por URL, SOLO en nombre de un tenant (SEC-06): storage del propio
   * tenant o del seed, o descarga externa con protección SSRF (runtime-media.ts). null si la
   * URL no está permitida o no se pudo leer.
   */
  loadMedia(url: string, scope: MediaScope): Promise<{ data: Uint8Array; mimeType: string } | null>
  /** ¿La URL se puede usar/entregar en nombre de este tenant? (sin E/S). */
  checkMediaUrl(url: string, scope: MediaScope): MediaUrlCheck
  /** URL absoluta (para proveedores externos) a partir de una URL de storage relativa. */
  absoluteUrl(url: string): string
  /** agente de voz de las llamadas al copiloto (sin definir = ElevenLabs con `fetch`). */
  voiceAgent?: VoiceAgentProvider
}

export interface IntegrationsOverrides {
  fetch?: HttpFetch
  clock?: Clock
  ai?: AiClient
  providers?: ProviderFactory
  queue?: JobQueue
  sleep?: (ms: number) => Promise<void>
  voiceAgent?: VoiceAgentProvider
}

export function createIntegrationsRuntime(
  ctx: { env: Env; storage: StorageService; logger: Logger },
  overrides: IntegrationsOverrides = {},
): IntegrationsRuntime {
  const { env, storage } = ctx
  const fetchFn: HttpFetch = overrides.fetch ?? ((input, init) => fetch(input, init))
  const apiOrigin = env.API_PUBLIC_URL.replace(/\/+$/, '')

  const absoluteUrl = (url: string) => {
    if (/^https?:\/\//i.test(url)) return url
    return `${apiOrigin}${url.startsWith('/') ? '' : '/'}${url}`
  }

  const policy = targetPolicyFromEnv(env)
  const MAX_MEDIA_BYTES = 16 * 1024 * 1024
  const check: IntegrationsRuntime['checkMediaUrl'] = (url, scope) =>
    checkMediaUrl(storage, scope, url, policy)
  const loadMedia: IntegrationsRuntime['loadMedia'] = async (url, scope) => {
    const target = check(url, scope)
    if (!target.ok) {
      ctx.logger.warn(
        { tenantId: scope.tenantId, reason: target.reason },
        'multimedia rechazada: la URL no es del almacenamiento del tenant ni externa segura',
      )
      return null
    }
    try {
      if (target.kind === 'storage')
        return await readStorageKey(
          storage,
          target.key,
          // adjuntos de la Bandeja hasta el tope de la vía (documentos de Meta: 100 MB).
          scope.allowConversationMedia ? 100 * 1024 * 1024 : MAX_MEDIA_BYTES,
        )
      return await safeDownload(target.url, {
        policy,
        maxBytes: MAX_MEDIA_BYTES,
        timeoutMs: 20_000,
      })
    } catch {
      return null
    }
  }

  return {
    fetch: fetchFn,
    clock: overrides.clock ?? systemClock,
    ai:
      overrides.ai ??
      createAiClient({
        baseUrl: env.AI_SERVICE_URL,
        token: env.AI_INTERNAL_TOKEN,
        fetch: fetchFn,
        agentTimeoutMs: env.AI_AGENT_TIMEOUT_MS,
      }),
    providers: overrides.providers ?? createProviderFactory({ env, fetch: fetchFn, loadMedia }),
    checkMediaUrl: check,
    queue: overrides.queue ?? createMemoryQueue({ autoRun: true, logger: ctx.logger }),
    sleep: overrides.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    loadMedia,
    absoluteUrl,
    ...(overrides.voiceAgent ? { voiceAgent: overrides.voiceAgent } : {}),
  }
}
