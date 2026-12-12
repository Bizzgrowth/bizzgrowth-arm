import type { AppDeps } from '../../context'
import { MEDIA_JOB_NAMES } from '../../integrations/runtime'
import type { StorageService } from '../../integrations/storage'
import { siblingKey } from '../../media-worker/message/plan'
import type { CopilotAttachment } from './store'
import { COPILOT_PLAY_SUFFIX } from './voice-retention'

/*
 * Reproducción de las notas de voz del copiloto en Safari/iOS (no reproduce OGG/Opus). La
 * Bandeja de clientes guarda la versión AAC en `messages.media.playUrl`; aquí no hay fila editable
 * (la bitácora es de solo agregar, 0486), así que el servicio `media` deja la versión M4A al lado
 * del audio con nombre fijo (`<original>-play.m4a`, trabajo `media-message` con `{tenantId, key}`)
 * y el historial la ofrece solo si ya existe en el almacenamiento.
 */

/** Pide al servicio `media` la versión AAC de un audio recién guardado (no frena el turno). */
export async function enqueueVoicePlayback(
  deps: Pick<AppDeps, 'storage' | 'integrations' | 'logger'>,
  tenantId: string,
  url: string,
): Promise<void> {
  const key = deps.storage.keyFromUrl(url)
  if (!key?.startsWith(`${tenantId}/whatsapp/`)) return
  try {
    await deps.integrations.queue.send(
      MEDIA_JOB_NAMES.message,
      { tenantId, key },
      { singletonKey: key },
    )
  } catch (err) {
    deps.logger.warn({ err: String(err), copilot: true }, 'copiloto: no se encoló la versión AAC')
  }
}

/** URL del audio original → URL de su versión AAC, solo de las que ya existen (y no vencieron). */
export async function voicePlayUrls(
  storage: Pick<StorageService, 'keyFromUrl' | 'stat' | 'urlFor'>,
  tenantId: string,
  attachments: (CopilotAttachment | null)[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const a of attachments) {
    if (a?.type !== 'voice' || a.expired || !a.url) continue
    const key = storage.keyFromUrl(a.url)
    if (!key?.startsWith(`${tenantId}/whatsapp/`)) continue
    const play = siblingKey(key, COPILOT_PLAY_SUFFIX)
    if (await storage.stat(play).catch(() => null)) out.set(a.url, storage.urlFor(play))
  }
  return out
}
