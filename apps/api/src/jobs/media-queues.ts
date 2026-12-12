import type { PgBoss } from 'pg-boss'
import { MEDIA_JOB_NAMES } from '../integrations/runtime'

/**
 * Opciones de las colas de multimedia (las crea quien llegue primero: la API, que encola, o
 * el servicio `media`, que consume). Los reintentos solo cubren caídas del proceso (el
 * trabajo vence y vuelve a la cola); un archivo inválido se marca `failed` sin reintentar.
 */
export const MEDIA_QUEUE_OPTIONS = {
  [MEDIA_JOB_NAMES.image]: {
    retryLimit: 2,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 10 * 60,
  },
  [MEDIA_JOB_NAMES.video]: {
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    // Un video de 2 GB puede tardar en convertirse; el trabajo vence tras 6 h.
    expireInSeconds: 6 * 60 * 60,
  },
  // Relleno: un solo trabajo en cola por archivo (`singletonKey` = id); fotos con prioridad.
  [MEDIA_JOB_NAMES.variants]: {
    retryLimit: 2,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 3 * 60 * 60,
    policy: 'short',
  },
  // Bandeja (fotos, audios y videos de las conversaciones). Cortos; un solo intento extra.
  [MEDIA_JOB_NAMES.message]: {
    retryLimit: 2,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: 20 * 60,
  },
  // foto de perfil de un contacto (< 1 s con libvips). Un solo intento extra.
  [MEDIA_JOB_NAMES.avatar]: {
    retryLimit: 2,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: 5 * 60,
  },
  // video para estados / reels del copiloto (≈ 15–60 s de CPU). Un intento extra si el
  // proceso se cae; el aviso de «no salió» lo da la API (`copilot-video-done` o el barrido).
  [MEDIA_JOB_NAMES.copilotVideo]: {
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 10 * 60,
  },
  // Escaneo del relleno: uno a la vez (si ya hay uno en cola o corriendo, no se duplica).
  [MEDIA_JOB_NAMES.backfill]: {
    retryLimit: 1,
    retryDelay: 300,
    expireInSeconds: 30 * 60,
    policy: 'exclusive',
  },
} as const

export async function ensureMediaQueues(boss: PgBoss): Promise<void> {
  for (const [name, options] of Object.entries(MEDIA_QUEUE_OPTIONS)) {
    if (await boss.getQueue(name)) continue
    await boss.createQueue(name, { policy: 'standard', ...options })
  }
}
