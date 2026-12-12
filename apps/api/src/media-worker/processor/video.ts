import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { StoredMediaVariant } from '../../db/schema'
import { videoLimitError, videoLimitsFromEnv, videoTimeoutMs } from '../limits'
import { frameRgb, type ModerationVerdict, sampleTimes } from '../moderation'
import {
  displayDimensions,
  fitWithin,
  isHdr,
  MAIN_LONG,
  MAIN_SHORT,
  planWhatsapp,
  posterSecond,
  progressFraction,
  WHATSAPP_TARGET_BYTES,
} from '../plan'
import { createHls, createWidthVariants, withOriginal } from '../renditions'
import { ffprobe, MediaError, run } from '../tools'
import {
  approvedFields,
  classify,
  dirOf,
  limitsOf,
  needsModeration,
  POSTER_MAX,
  type Processed,
  quarantine,
  type Row,
  THUMB_MAX,
  type WorkerDeps,
} from './common'

// ------------------------------------------------------------------ videos

/** Filtro de escala (+ mapeo HDR → SDR si aplica). */
function videoFilter(
  target: { width: number; height: number },
  hdrTransfer: string | null,
): string {
  const scale = `scale=${target.width}:${target.height}:flags=lanczos`
  if (!hdrTransfer) return `${scale},format=yuv420p`
  // Entrada explícita (BT.2020 + HLG/PQ): zscale no adivina el espacio de color.
  return [
    `zscale=tin=${hdrTransfer}:pin=bt2020:min=bt2020nc:t=linear:npl=100`,
    'format=gbrpf32le',
    'zscale=p=bt709',
    'tonemap=tonemap=hable:desat=0',
    'zscale=t=bt709:m=bt709:r=tv',
    scale,
    'format=yuv420p',
  ].join(',')
}

/**
 * ffmpeg con tiempo máximo (SEC-09: max(10 min, 6 × duración)) y solo protocolos locales
 * (SEC-08). `args` lleva el formato de entrada (`-f`) antes de `-i`.
 */
async function encode(
  deps: WorkerDeps,
  args: string[],
  durationSec: number,
  onFraction?: (f: number) => void,
) {
  await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      '-threads',
      String(deps.env.MEDIA_FFMPEG_THREADS),
      ...args,
    ],
    {
      signal: deps.signal,
      timeoutMs: videoTimeoutMs(durationSec),
      onStdoutLine: (line) => {
        const f = progressFraction(line, durationSec)
        if (f !== null) onFraction?.(f)
      },
    },
  )
}

export async function processVideo(
  deps: WorkerDeps,
  row: Row,
  input: string,
  work: string,
  progress: (p: number) => void,
  demuxer: string,
  extendDeadline: (ms: number) => void,
): Promise<Processed> {
  const probe = await ffprobe(input, { demuxer, signal: deps.signal })
  const tooBig = videoLimitError(probe, videoLimitsFromEnv(limitsOf(deps)))
  if (tooBig) throw new MediaError(tooBig)
  // Conversión principal + HLS + WhatsApp: cada una con su tope; el trabajo, 3 veces ese tope.
  extendDeadline(3 * videoTimeoutMs(probe.durationSec))
  const shown = displayDimensions({ width: probe.width, height: probe.height }, probe.rotation)

  // Moderación ANTES de convertir: N cuadros repartidos del original (formato forzado).
  let verdict: ModerationVerdict | null = null
  if (needsModeration(deps, row)) {
    const times = sampleTimes(probe.durationSec, limitsOf(deps).MODERATION_VIDEO_FRAMES)
    const classified = await classify(
      deps,
      'video',
      times.map((t) => () => frameRgb(input, { atSec: t, demuxer, signal: deps.signal })),
    )
    verdict = classified.verdict
    const index = classified.index
    progress(5)
    // solo la alta confianza oculta el video; el resto se publica (con alerta si aplica).
    if (verdict.status === 'rejected') {
      // Vista previa privada: el cuadro más dudoso, a 640 px.
      const previewDims = fitWithin(shown, THUMB_MAX, THUMB_MAX)
      let preview: string | null = path.join(work, 'preview.webp')
      try {
        await encode(
          deps,
          [
            '-f',
            demuxer,
            '-ss',
            (times[index] ?? 0).toFixed(2),
            '-i',
            input,
            '-frames:v',
            '1',
            '-vf',
            `scale=${previewDims.width}:${previewDims.height}:flags=lanczos`,
            '-c:v',
            'libwebp',
            '-quality',
            '70',
            preview,
          ],
          probe.durationSec,
        )
      } catch (err) {
        if (deps.signal?.aborted) throw err
        preview = null
      }
      return quarantine(deps, row, preview, verdict, {
        ...shown,
        durationMs: Math.round(probe.durationSec * 1000),
      })
    }
  }

  const target = fitWithin(shown, MAIN_LONG, MAIN_SHORT)
  const hdrTransfer =
    deps.hdrTonemap && isHdr(probe.colorTransfer) ? (probe.colorTransfer ?? null) : null
  const main = path.join(work, 'video.mp4')
  const audio = probe.hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ac', '2'] : ['-an']
  const encodeMain = (transfer: string | null) =>
    encode(
      deps,
      [
        '-f',
        demuxer,
        '-i',
        input,
        '-map',
        '0:v:0',
        ...(probe.hasAudio ? ['-map', '0:a:0'] : []),
        '-vf',
        videoFilter(target, transfer),
        '-fpsmax',
        '60',
        '-c:v',
        'libx264',
        '-preset',
        deps.env.MEDIA_VIDEO_PRESET,
        '-crf',
        String(deps.env.MEDIA_VIDEO_CRF),
        '-profile:v',
        'high',
        '-maxrate',
        '8M',
        '-bufsize',
        '16M',
        ...audio,
        // Sin metadatos (ubicación GPS de los teléfonos) y con el índice al inicio (streaming).
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        '-nostats',
        main,
      ],
      probe.durationSec,
      (f) => progress(5 + f * 55),
    )

  try {
    try {
      await encodeMain(hdrTransfer)
    } catch (err) {
      // HDR con metadatos raros: se reintenta sin mapeo de tonos (colores algo lavados, pero sale).
      if (!hdrTransfer || deps.signal?.aborted) throw err
      deps.logger.warn({ err, mediaId: row.id }, 'mapeo HDR falló; se convierte sin él')
      await encodeMain(null)
    }
  } catch (err) {
    if (deps.signal?.aborted) throw err
    throw new MediaError(
      'No se pudo convertir el video: el archivo está dañado o no es compatible',
      String(err),
    )
  }

  // Video adaptativo (HLS) desde la versión ya convertida. Es una mejora: si falla, el video
  // sigue disponible en MP4 y el relleno (`media-variants`) lo reintenta más tarde.
  let hlsKey: string | null = null
  try {
    hlsKey = await createHls(deps, {
      input: main,
      src: target,
      hasAudio: probe.hasAudio,
      durationSec: probe.durationSec,
      videoKey: `${dirOf(row)}/video.mp4`,
      work,
      onFraction: (f) => progress(60 + f * 20),
    })
  } catch (err) {
    if (deps.signal?.aborted) throw err
    deps.logger.warn({ err, mediaId: row.id }, 'no se pudo crear el video adaptativo (HLS)')
  }

  // Póster y miniatura desde la versión ya convertida (rotada y en SDR).
  const poster = path.join(work, 'poster.webp')
  const thumb = path.join(work, 'thumb.webp')
  const at = posterSecond(probe.durationSec).toFixed(2)
  const posterDims = fitWithin(target, POSTER_MAX, POSTER_MAX)
  const thumbDims = fitWithin(target, THUMB_MAX, THUMB_MAX)
  for (const [file, dims, quality] of [
    [poster, posterDims, '80'],
    [thumb, thumbDims, '75'],
  ] as const) {
    await encode(
      deps,
      [
        '-ss',
        at,
        '-f',
        'mov',
        '-i',
        main,
        '-frames:v',
        '1',
        '-vf',
        `scale=${dims.width}:${dims.height}:flags=lanczos`,
        '-c:v',
        'libwebp',
        '-quality',
        quality,
        file,
      ],
      probe.durationSec,
    )
  }
  progress(85)
  const base = dirOf(row)
  const posterKey = `${base}/poster.webp`
  // Versiones por ancho del póster (la del reproductor en móvil pesa un tercio).
  let posterVariants: StoredMediaVariant[] = []
  try {
    posterVariants = withOriginal(
      await createWidthVariants(deps, { input: poster, src: posterDims, key: posterKey, work }),
      { key: posterKey, ...posterDims },
    )
  } catch (err) {
    if (deps.signal?.aborted) throw err
    deps.logger.warn({ err, mediaId: row.id }, 'no se pudieron crear las versiones del póster')
  }

  // Versión para WhatsApp (≤ 16 MB): la principal si ya cabe; si no, una más liviana.
  const mainSize = (await stat(main)).size
  let whatsappKey: string | null = null
  let whatsappFile: string | null = null
  const waTarget = deps.whatsappTargetBytes ?? WHATSAPP_TARGET_BYTES
  if (mainSize <= waTarget) {
    whatsappKey = `${base}/video.mp4`
  } else {
    for (const factor of [1, 0.82]) {
      const plan = planWhatsapp(target, probe.durationSec, probe.hasAudio, factor, waTarget)
      if (!plan) break
      const out = path.join(work, 'whatsapp.mp4')
      try {
        await encode(
          deps,
          [
            '-f',
            'mov',
            '-i',
            main,
            '-map',
            '0:v:0',
            ...(probe.hasAudio ? ['-map', '0:a:0'] : []),
            '-vf',
            `scale=${plan.width}:${plan.height}:flags=lanczos,format=yuv420p`,
            '-c:v',
            'libx264',
            '-preset',
            deps.env.MEDIA_VIDEO_PRESET,
            '-profile:v',
            'main',
            '-b:v',
            `${plan.videoKbps}k`,
            '-maxrate',
            `${plan.videoKbps}k`,
            '-bufsize',
            `${plan.videoKbps * 2}k`,
            ...(probe.hasAudio
              ? ['-c:a', 'aac', '-b:a', `${plan.audioKbps}k`, '-ac', '2']
              : ['-an']),
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
            '-progress',
            'pipe:1',
            '-nostats',
            out,
          ],
          probe.durationSec,
          (f) => progress(85 + f * 14),
        )
      } catch (err) {
        if (deps.signal?.aborted) throw err
        deps.logger.warn({ err, mediaId: row.id }, 'no se pudo crear la versión para WhatsApp')
        break
      }
      if ((await stat(out)).size <= waTarget) {
        whatsappFile = out
        whatsappKey = `${base}/whatsapp.mp4`
        break
      }
      await rm(out, { force: true })
    }
  }

  const mainStored = await deps.storage.putFile(`${base}/video.mp4`, main, 'video/mp4', {
    move: true,
  })
  await deps.storage.putFile(posterKey, poster, 'image/webp', { move: true })
  await deps.storage.putFile(`${base}/thumb.webp`, thumb, 'image/webp', { move: true })
  if (whatsappFile) {
    await deps.storage.putFile(`${base}/whatsapp.mp4`, whatsappFile, 'video/mp4', { move: true })
  }
  return {
    storageKey: mainStored.key,
    thumbKey: `${base}/thumb.webp`,
    posterKey,
    whatsappKey,
    variants: posterVariants,
    hlsKey,
    width: target.width,
    height: target.height,
    durationMs: Math.round(probe.durationSec * 1000),
    outputBytes: mainStored.size,
    ...approvedFields(row, verdict),
  }
}
