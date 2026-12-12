import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type MessageMedia, messageMediaSchema } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { messages } from '../../db/schema'
import { publishEvent } from '../../realtime/hub'
import {
  imageLimitError,
  imageLimitsFromEnv,
  videoLimitError,
  videoLimitsFromEnv,
  videoTimeoutMs,
} from '../limits'
import { limitsOf, type WorkerDeps } from '../processor/common'
import { ffprobe, MediaError, vipsDimensions, vipsPages } from '../tools'
import {
  audioDurationMs,
  audioWaveform,
  imageForSending,
  imagePreview,
  imageThumb,
  toM4a,
  toVoiceOgg,
  videoPoster,
  videoToMp4,
} from './convert'
import { planAudio, planImage, planVideo, siblingKey, videoNeedsTranscode } from './plan'

/*
 * Cola `media-message`: prepara la multimedia de un mensaje de la Bandeja.
 *  - Foto/sticker: dimensiones, miniatura (animada si lo es), vista previa WebP de HEIC/HEIF/TIFF
 *    (el original se conserva para descargar) y, al ENVIAR, JPEG si el formato no lo acepta
 *    WhatsApp.
 *  - Audio/nota de voz: duración, forma de onda, M4A/AAC (Safari/iOS no reproduce OGG/Opus) y,
 *    al ENVIAR una nota de voz, OGG/Opus mono (nota de voz real de WhatsApp).
 *  - Video: duración, dimensiones, póster y, si no es H.264 en MP4 (MOV/HEVC de iPhone), MP4.
 * Lee y escribe SOLO `messages.media` (rol `app_media`, permisos por columna; migración 0336).
 * Un archivo inválido queda `failed` (se sigue pudiendo descargar el original); una caída del
 * proceso la reintenta pg-boss.
 */

export interface MessageMediaJob {
  tenantId: string
  messageId: string
}

/** versión AAC de la nota de voz del copiloto (el archivo no es un mensaje de la Bandeja). */
export interface CopilotVoiceJob {
  tenantId: string
  /** Clave del audio original (`<tenant>/whatsapp/…`); la AAC queda como `<nombre>-play.m4a`. */
  key: string
}

async function head(file: string): Promise<Uint8Array> {
  const fh = await open(file, 'r')
  try {
    const buf = new Uint8Array(4096)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

type Patch = Partial<MessageMedia>

async function processFile(
  deps: WorkerDeps,
  media: MessageMedia,
  key: string,
  file: string,
  work: string,
  a: { kind: string; outbound: boolean },
): Promise<Patch> {
  const bytes = await head(file)
  const put = async (local: string, suffix: string, mime: string) => {
    const stored = await deps.storage.putFile(siblingKey(key, suffix), local, mime, { move: true })
    return deps.storage.urlFor(stored.key)
  }
  if (a.kind === 'image' || a.kind === 'sticker') {
    const plan = planImage(bytes, a.outbound)
    if (!plan) throw new MediaError('El archivo no es una imagen válida')
    const dims = await vipsDimensions(file)
    const pages = plan.format === 'gif' || plan.format === 'webp' ? await vipsPages(file) : 1
    const tooBig = imageLimitError({ ...dims, pages }, imageLimitsFromEnv(limitsOf(deps)))
    if (tooBig) throw new MediaError(tooBig)
    const animated = pages > 1
    const patch: Patch = { width: dims.width, height: dims.height, animated }
    if (a.kind === 'image') {
      patch.thumbUrl = await put(
        await imageThumb(file, work, animated, deps.signal),
        'thumb.webp',
        'image/webp',
      )
    }
    if (plan.preview) {
      patch.previewUrl = await put(
        await imagePreview(file, work, deps.signal),
        'preview.webp',
        'image/webp',
      )
    }
    if (plan.send) {
      patch.sendUrl = await put(
        await imageForSending(file, work, deps.signal),
        'send.jpg',
        'image/jpeg',
      )
    }
    return patch
  }
  if (a.kind === 'audio' || a.kind === 'voice') {
    const plan = planAudio(bytes, { outbound: a.outbound, voice: a.kind === 'voice' })
    if (!plan) throw new MediaError('El archivo no es un audio válido')
    const patch: Patch = {
      durationMs: (await audioDurationMs(file, plan.demuxer, deps.signal)) ?? media.durationMs,
      waveform: await audioWaveform(file, plan.demuxer, deps.signal),
    }
    if (plan.play) {
      patch.playUrl = await put(
        await toM4a(file, plan.demuxer, work, deps.signal),
        'play.m4a',
        'audio/mp4',
      )
    }
    if (plan.voice) {
      patch.sendUrl = await put(
        await toVoiceOgg(file, plan.demuxer, work, deps.signal),
        'voice.ogg',
        'audio/ogg',
      )
    }
    return patch
  }
  if (a.kind === 'video') {
    const plan = planVideo(bytes)
    if (!plan) throw new MediaError('El archivo no es un video válido')
    const probe = await ffprobe(file, { demuxer: plan.demuxer, signal: deps.signal })
    const limitErr = videoLimitError(probe, videoLimitsFromEnv(limitsOf(deps)))
    if (limitErr) throw new MediaError(limitErr)
    const patch: Patch = {
      width: probe.width,
      height: probe.height,
      durationMs: Math.round(probe.durationSec * 1000),
    }
    const at = Math.min(1, probe.durationSec / 10)
    patch.posterUrl = await put(
      await videoPoster(file, plan.demuxer, at, work, deps.signal),
      'poster.webp',
      'image/webp',
    )
    if (videoNeedsTranscode(plan.demuxer, probe.videoCodec)) {
      const mp4 = await videoToMp4(
        file,
        plan.demuxer,
        work,
        videoTimeoutMs(probe.durationSec),
        deps.signal,
      )
      patch.playUrl = await put(mp4, 'play.mp4', 'video/mp4')
      if (a.outbound) patch.sendUrl = patch.playUrl
    }
    return patch
  }
  return {}
}

/**
 * las notas de voz del copiloto no tienen fila en `messages`: solo se crea al lado del audio la
 * versión M4A/AAC (Safari/iOS no reproduce OGG/Opus). No escribe en la base: la API la encuentra por
 * su nombre fijo (`<original>-play.m4a`). Solo claves del MISMO tenant bajo `whatsapp/`.
 */
export async function processCopilotVoiceJob(
  deps: WorkerDeps,
  job: CopilotVoiceJob,
): Promise<void> {
  if (!job.key.startsWith(`${job.tenantId}/whatsapp/`) || job.key.includes('..')) return
  const target = siblingKey(job.key, 'play.m4a')
  if (await deps.storage.stat(target)) return
  const work = await mkdtemp(path.join(deps.env.MEDIA_TMP_DIR ?? tmpdir(), 'cvoice-'))
  try {
    const local = await deps.storage.toLocalFile(job.key, work)
    try {
      const plan = planAudio(await head(local.path), { outbound: false, voice: true })
      if (!plan?.play) return
      const m4a = await toM4a(local.path, plan.demuxer, work, deps.signal)
      await deps.storage.putFile(target, m4a, 'audio/mp4', { move: true })
    } finally {
      await local.cleanup()
    }
  } catch (err) {
    if (!(err instanceof MediaError)) throw err
    deps.logger.warn({ err: err.message, key: job.key }, 'nota de voz del copiloto no procesable')
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

export async function processMessageMediaJob(
  deps: WorkerDeps,
  job: MessageMediaJob,
): Promise<void> {
  const [row] = await deps.withSystem((tx) =>
    tx
      .select({
        id: messages.id,
        tenantId: messages.tenantId,
        conversationId: messages.conversationId,
        media: messages.media,
      })
      .from(messages)
      .where(eq(messages.id, job.messageId)),
  )
  if (!row || row.tenantId !== job.tenantId) return
  const parsed = messageMediaSchema.safeParse(row.media)
  if (!parsed.success || parsed.data.status !== 'processing') return
  const media = parsed.data
  const key = deps.storage.keyFromUrl(media.url)
  // Solo archivos de conversaciones del MISMO tenant (nunca otra ruta).
  if (!key?.startsWith(`${row.tenantId}/whatsapp/`)) return
  // `kind` no está entre las columnas que ve `app_media`: se deduce del archivo y de `voice`.
  const kind = media.voice
    ? 'voice'
    : media.mime.startsWith('video/')
      ? 'video'
      : media.mime.startsWith('audio/')
        ? 'audio'
        : media.mime.startsWith('image/')
          ? 'image'
          : 'document'
  const outbound = key.startsWith(`${row.tenantId}/whatsapp/out/`)
  const work = await mkdtemp(path.join(deps.env.MEDIA_TMP_DIR ?? tmpdir(), 'msg-'))
  let patch: Patch
  try {
    const local = await deps.storage.toLocalFile(key, work)
    try {
      patch = {
        ...(await processFile(deps, media, key, local.path, work, { kind, outbound })),
        status: 'ready',
      }
    } finally {
      await local.cleanup()
    }
  } catch (err) {
    if (!(err instanceof MediaError)) throw err
    deps.logger.warn(
      { err: err.message, messageId: row.id },
      'multimedia de la Bandeja no procesable',
    )
    patch = { status: 'failed' }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  await deps.withSystem(async (tx) => {
    await tx
      .update(messages)
      .set({ media: { ...media, ...patch } })
      .where(eq(messages.id, row.id))
    await publishEvent(tx, row.tenantId, 'message.updated', {
      id: row.id,
      conversationId: row.conversationId,
      change: 'media',
    })
  })
}
