import { randomUUID } from 'node:crypto'
import {
  hasTranscriptDoubts,
  INBOX_MEDIA_SETTINGS_DEFAULTS,
  type InboxMediaSettings,
  maskPhone,
  sniffImageMime,
} from '@inmobiliaria/contracts'
import type { MediaInput, MediaUnderstanding } from '../../../integrations/ai/client'
import { errorMessage, UpstreamError } from '../../../integrations/http'
import { EXT_BY_MIME } from '../../../integrations/storage'
import { safeStoredImage } from '../../../lib/image-safety'
import { resolveLlmChain } from '../../ai-providers/chain'
import { recordAiUsage } from '../../ai-usage/record'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { botCtx, logStep, tenantInfo } from '../store'
import { baseText } from './inbound-media'
import {
  DOCUMENT_INLINE_MAX_CHARS,
  documentBlock,
  imageBlock,
  type MediaFailure,
  oggDurationSeconds,
  readDocument,
  withCaption,
} from './media-text'
import { transcriptionVocabulary } from './media-vocabulary'
import type { InboundJob, PipelineDeps } from './shared'
import { summarizeVoiceNote, voiceSummaryForInbox, wantsVoiceSummary } from './voice-summary'

/*
 * Entender lo que manda el cliente. Descarga el adjunto, lo guarda (privado, misma RLS que
 * el mensaje) y lo convierte en texto para el Empleado IA:
 *
 *   nota de voz / audio → transcripción (queda en `messages.media.transcript`: el equipo la ve
 *                         bajo la burbuja; el turno la recibe como «nota de voz transcrita»)
 *   imagen              → descripción útil para el negocio (`media.aiSummary`)
 *   documento           → PDF o texto: resumen corto (`media.aiSummary`); las primeras páginas y
 *                         con tope de caracteres; un PDF escaneado va a un proveedor que lea PDF
 *
 * Límites y costo (Configuración › Bandeja, `tenants.settings.inbox`): se puede apagar, tamaño
 * máximo, minutos de audio y páginas de documento. Cada archivo se procesa UNA vez: el webhook
 * repetido lo corta `inbound_dedup`, el resultado queda guardado en el mensaje y, por si el mismo
 * id vuelve a pasar por aquí, una caché en memoria por id del mensaje. El consumo se anota en la
 * tabla de uso de la IA (origen `media`) y cada intento deja un paso en el monitor
 * (`media_understanding`) con proveedor, tamaño y motivo. NUNCA se registra el contenido.
 *
 * Si ningún proveedor puede (o está apagado, o es demasiado grande), el cliente recibe una
 * respuesta honesta («no pude escuchar tu audio, ¿me lo escribes?»): nunca silencio.
 *
 * las notas de voz van primero a la transcripción PROPIA del servidor (gratis; Configuración
 * › Bandeja elige «Propio», «Solo propio» o «Proveedores de IA») con el vocabulario de los datos de
 * la inmobiliaria (ciudades y barrios del inventario). Lo que no se entendió llega marcado
 * («[no se entiende]», «[¿palabra?]»): queda así en la Bandeja y el turno le pide a la IA que
 * pregunte solo por esa parte si es un dato importante (`voiceBlock`).
 */

export interface MediaResult {
  text: string
  url: string | null
  failed: MediaFailure | null
  /** archivo guardado (tipo real y tamaño) y transcripción, para la burbuja. */
  stored?: { url: string; mime: string; size: number } | null
  transcript?: string | null
  /** Lo que la IA entendió de una imagen o un documento (solo para el equipo). o el resumen de una nota de voz larga. */
  aiSummary?: string | null
  /** duración de la nota de voz (OGG) si se pudo leer. */
  seconds?: number | null
}

const MEDIA_TYPES = ['image', 'audio', 'document', 'video', 'sticker']
const MB = 1024 * 1024
/** Un PDF escaneado viaja completo a la IA: más allá de esto no se envía. */
const SCANNED_PDF_MAX_BYTES = 8 * MB

type Kind = 'audio' | 'image' | 'document'

const CACHE_TTL_MS = 15 * 60_000
const CACHE_MAX = 300
const cache = new Map<string, { at: number; value: MediaUnderstanding }>()

function cached(key: string | null, now: number): MediaUnderstanding | null {
  const hit = key ? cache.get(key) : undefined
  return hit && now - hit.at < CACHE_TTL_MS ? hit.value : null
}

function remember(key: string | null, value: MediaUnderstanding, now: number): void {
  if (!key) return
  cache.set(key, { at: now, value })
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

/** Solo pruebas. */
export const clearMediaCache = () => cache.clear()

/** Vocabulario de la transcripción; nunca rompe el audio (sin él, solo el del negocio). */
async function vocabulary(deps: PipelineDeps, tenantId: string): Promise<string[]> {
  try {
    return await deps.data.withTenant(botCtx(tenantId), (tx) =>
      transcriptionVocabulary(tx, tenantId),
    )
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'sin vocabulario para la transcripción')
    return []
  }
}

async function mediaSettings(
  deps: PipelineDeps,
  tenantId: string,
): Promise<{ inbox: InboxMediaSettings; timezone: string }> {
  const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
  return {
    inbox: info?.settings.inbox ?? INBOX_MEDIA_SETTINGS_DEFAULTS,
    timezone: info?.settings.timezone ?? 'America/Bogota',
  }
}

/** Motivo del fallo apto para el monitor (el código del servicio de IA, nunca el contenido). */
function failureReason(err: unknown): string {
  if (err instanceof UpstreamError) {
    if (err.status === 503) return 'no_provider'
    if (err.status === 0) return 'ai_unreachable'
    return 'providers_failed'
  }
  return 'error'
}

interface Ctx {
  deps: PipelineDeps
  m: InboundJob
  kind: Kind
  bytes: number
  timezone: string
}

/** Paso del monitor del adjunto: qué pasó, con qué proveedor y cuánto pesaba (sin contenido). */
function step(c: Ctx, status: 'ok' | 'error' | 'skipped', details: Record<string, unknown>) {
  return logStep(c.deps, {
    tenantId: c.m.tenantId,
    // B4: en un grupo el monitor solo guarda el celular enmascarado del participante.
    phone: c.m.isGroup ? maskPhone(c.m.from) : c.m.from,
    whatsappMsgId: c.m.messageId,
    step: 'media_understanding',
    status,
    details: { kind: c.kind, bytes: c.bytes, ...details },
  })
}

/**
 * Llama a la IA una sola vez por mensaje, anota el consumo y el paso del monitor. Devuelve el
 * texto o null si ningún proveedor pudo (el llamador decide la respuesta honesta).
 */
async function understand(
  c: Ctx,
  input: MediaInput,
  extra: Record<string, unknown> = {},
): Promise<string | null> {
  const { deps, m } = c
  const key = m.messageId ? `${m.channelId}:${m.messageId}:${input.kind}` : null
  const now = deps.integrations.clock.now()
  const hit = cached(key, now.getTime())
  if (hit) {
    await step(c, 'ok', { ...extra, cached: true })
    return hit.text.trim() || null
  }
  const started = Date.now()
  try {
    const out = await deps.integrations.ai.understand({
      ...input,
      llm: await resolveLlmChain(deps),
    })
    remember(key, out, now.getTime())
    await recordAiUsage(deps, {
      tenantId: m.tenantId,
      source: 'media',
      leadId: null,
      conversationId: null,
      version: null,
      usage: out.usage ? { ...out.usage, rounds: 1 } : null,
      tools: [],
      durationMs: Date.now() - started,
      outcome: 'ok',
      timezone: c.timezone,
      occurredAt: now,
    })
    const text = out.text.trim()
    await step(c, text ? 'ok' : 'error', {
      ...extra,
      ...(text ? {} : { reason: 'empty' }),
      // si quedaron tramos dudosos (solo sí/no: nunca el contenido).
      ...(input.kind === 'audio' ? { doubtful: hasTranscriptDoubts(text) } : {}),
      provider: out.usage?.provider ?? null,
      model: out.usage?.model ?? null,
      tokens_in: out.usage?.tokens_in ?? 0,
      tokens_out: out.usage?.tokens_out ?? 0,
      chars: text.length,
      duration_ms: Date.now() - started,
    })
    return text || null
  } catch (err) {
    deps.logger.warn(
      { err: errorMessage(err), kind: c.kind, bytes: c.bytes },
      'la IA no pudo procesar el adjunto del cliente',
    )
    await step(c, 'error', { ...extra, reason: failureReason(err) })
    return null
  }
}

/**
 * `team_chat` = mensaje de un GRUPO para la Bandeja: se guarda el archivo y las notas de voz
 * se transcriben SOLO con el transcriptor propio (sin costo); nunca se describe una foto ni se
 * resume un documento con la IA (la IA no lee los grupos).
 */
export type MediaMode = 'customer' | 'team_chat'

/** Descarga la multimedia, la guarda y la convierte en texto (transcripción/descripción). */
export async function processMedia(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  m: InboundJob,
  mode: MediaMode = 'customer',
  /** resumir la nota de voz larga de un CLIENTE (el copiloto lo pide en false: es del equipo). */
  opts: { clientSummary?: boolean } = {},
): Promise<MediaResult> {
  const out: MediaResult = { text: baseText(m), url: null, failed: null }
  if (!m.mediaRef || !MEDIA_TYPES.includes(m.type)) return out
  let file: { data: Uint8Array; mimeType: string }
  try {
    file = await channel.provider.downloadMedia(m.mediaRef)
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'no se pudo descargar la multimedia entrante')
    return { ...out, failed: m.type === 'audio' ? 'audio' : m.type === 'image' ? 'image' : null }
  }
  const declared =
    (file.mimeType || m.mediaRef.mimeType || 'application/octet-stream').split(';')[0]?.trim() ?? ''
  // una foto se guarda con el tipo de su FIRMA y sin metadatos (GPS del cliente) si su
  // estructura se puede reescribir; si no, tal cual (es privada y se sirve con `nosniff`).
  const sniffed = m.type === 'audio' || m.type === 'video' ? null : sniffImageMime(file.data)
  const realImage = m.type === 'image' || m.type === 'sticker' ? sniffed : null
  const mime = realImage ?? declared
  let storedData = file.data
  // Los stickers (WebP animado) se guardan tal cual: reescribirlos podría perder la animación.
  if (realImage && m.type === 'image') {
    try {
      storedData = safeStoredImage(file.data, realImage)
    } catch {
      storedData = file.data
    }
  }
  if (deps.storage.configured) {
    try {
      const ext = EXT_BY_MIME[mime] ?? (mime.startsWith('audio/') ? 'ogg' : 'bin')
      // Carpeta privada histórica `whatsapp/` para todos los canales (adjuntos de escalación E-1).
      const stored = await deps.storage.put(
        `${m.tenantId}/whatsapp/${randomUUID()}.${ext}`,
        storedData,
        mime,
      )
      out.url = stored.url
      out.stored = { url: stored.url, mime, size: storedData.byteLength }
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err) }, 'no se pudo guardar la multimedia entrante')
    }
  }
  if (m.type === 'video' || m.type === 'sticker') return out
  if (mode === 'team_chat' && m.type !== 'audio') return out

  const { inbox, timezone } = await mediaSettings(deps, m.tenantId)
  // Una foto enviada «como documento» se describe como imagen.
  const kind: Kind =
    m.type === 'audio' ? 'audio' : m.type === 'image' || sniffed ? 'image' : 'document'
  const c: Ctx = { deps, m, kind, bytes: file.data.byteLength, timezone }
  const caption = (m.mediaRef.caption ?? m.text).trim() || null
  const name = m.mediaRef.filename ?? 'documento'
  const tooBig = file.data.byteLength > inbox.ai_media_max_mb * MB

  if (kind === 'audio') {
    if (!inbox.ai_media_understanding && mode === 'customer') {
      await step(c, 'skipped', { reason: 'disabled' })
      return { ...out, failed: 'audio_off' }
    }
    const seconds = oggDurationSeconds(file.data)
    if (tooBig || (seconds !== null && seconds > inbox.ai_audio_max_minutes * 60)) {
      await step(c, 'skipped', { reason: tooBig ? 'too_large' : 'too_long', seconds })
      return { ...out, failed: 'audio_long' }
    }
    const text = await understand(
      c,
      {
        kind,
        data: file.data,
        mimeType: file.mimeType,
        // en un grupo solo el transcriptor propio (gratis), nunca un proveedor de IA.
        transcriber: mode === 'team_chat' ? 'own_only' : inbox.ai_transcription_provider,
        vocabulary: await vocabulary(deps, m.tenantId),
      },
      {
        seconds,
        transcriber: mode === 'team_chat' ? 'own_only' : inbox.ai_transcription_provider,
      },
    )
    if (!text) return { ...out, failed: 'audio', seconds }
    // nota de voz LARGA de un cliente → resumen para el equipo (apagado por defecto: gasta).
    const summary =
      mode === 'customer' &&
      opts.clientSummary !== false &&
      wantsVoiceSummary(inbox, 'client', seconds)
        ? await summarizeVoiceNote(deps, {
            tenantId: m.tenantId,
            tenantName: '',
            timezone,
            speaker: 'client',
            transcript: text,
            seconds,
            source: 'media',
          })
        : null
    return {
      ...out,
      text,
      transcript: text,
      seconds,
      ...(summary ? { aiSummary: voiceSummaryForInbox(summary) } : {}),
    }
  }

  if (kind === 'image') {
    let description: string | null = null
    if (!inbox.ai_media_understanding || tooBig) {
      await step(c, 'skipped', { reason: tooBig ? 'too_large' : 'disabled' })
    } else {
      description = await understand(c, {
        kind,
        data: file.data,
        mimeType: sniffed ?? file.mimeType,
        caption: caption ?? '',
      })
    }
    return { ...out, text: withCaption(caption, imageBlock(description)), aiSummary: description }
  }

  let summary: string | null = null
  let partial = false
  if (!inbox.ai_media_understanding || tooBig) {
    await step(c, 'skipped', { reason: tooBig ? 'too_large' : 'disabled' })
  } else {
    try {
      const doc = await readDocument(file.data, mime, inbox.ai_document_max_pages)
      if (doc.kind === 'unsupported') {
        await step(c, 'skipped', { reason: 'unsupported_type' })
      } else if (doc.kind === 'scanned') {
        if (file.data.byteLength > SCANNED_PDF_MAX_BYTES) {
          await step(c, 'skipped', { reason: 'scanned_too_large', pages: doc.pages })
        } else {
          summary = await understand(
            c,
            { kind, filename: name, pdf: file.data },
            { pages: doc.pages, scanned: true },
          )
        }
      } else if (doc.text.length <= DOCUMENT_INLINE_MAX_CHARS) {
        // Corto: su texto ya es el dato (sin gastar en la IA).
        summary = doc.text
        await step(c, 'ok', { inline: true, chars: doc.text.length, pages: doc.pages })
      } else {
        partial = doc.partial
        summary = await understand(
          c,
          { kind, filename: name, text: doc.text },
          { pages: doc.pages, partial },
        )
      }
    } catch (err) {
      deps.logger.warn({ err: errorMessage(err) }, 'no se pudo leer el documento del cliente')
      await step(c, 'error', { reason: 'unreadable' })
    }
  }
  return {
    ...out,
    text: withCaption(caption, documentBlock(name, summary, { partial })),
    aiSummary: summary,
  }
}
