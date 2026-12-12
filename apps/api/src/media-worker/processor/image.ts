import { open } from 'node:fs/promises'
import path from 'node:path'
import type { ImageFormat } from '@inmobiliaria/contracts'
import type { StoredMediaVariant } from '../../db/schema'
import { bmpDimensions, type ImageLimits, imageLimitError, imageLimitsFromEnv } from '../limits'
import { frameRgb, type ModerationVerdict, sampleTimes } from '../moderation'
import { createWidthVariants, withOriginal } from '../renditions'
import { MediaError, run, vipsDimensions, vipsPages } from '../tools'
import {
  approvedFields,
  classify,
  dirOf,
  IMAGE_MAX,
  limitsOf,
  needsModeration,
  type Processed,
  quarantine,
  type Row,
  THUMB_MAX,
  type WorkerDeps,
} from './common'

// ------------------------------------------------------------------ imágenes

const UNREADABLE = 'No se pudo leer la imagen: el archivo está dañado o no es compatible'

/**
 * BMP: libvips no lo abre sin ImageMagick (que no se instala), así que ffmpeg (decodificador
 * interno, formato FORZADO `bmp_pipe`, solo archivos locales) lo pasa a PNG sin pérdida. El límite
 * de píxeles se comprueba ANTES con la cabecera del BMP y ffmpeg además lo impone (`-max_pixels`).
 */
async function bmpToPng(
  deps: WorkerDeps,
  input: string,
  work: string,
  limits: ImageLimits,
): Promise<string> {
  const fh = await open(input, 'r')
  const head = new Uint8Array(64)
  try {
    await fh.read(head, 0, head.length, 0)
  } finally {
    await fh.close()
  }
  const dims = bmpDimensions(head)
  if (!dims) throw new MediaError(UNREADABLE)
  const tooBig = imageLimitError({ ...dims, pages: 1 }, limits)
  if (tooBig) throw new MediaError(tooBig)
  const out = path.join(work, 'bmp.png')
  try {
    await run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-protocol_whitelist',
        'file,pipe',
        '-max_pixels',
        String(limits.maxPixels),
        '-f',
        'bmp_pipe',
        '-i',
        input,
        '-frames:v',
        '1',
        '-map_metadata',
        '-1',
        '-c:v',
        'png',
        '-f',
        'image2',
        '-y',
        out,
      ],
      { timeoutMs: 60_000, signal: deps.signal },
    )
  } catch (err) {
    throw new MediaError(UNREADABLE, String(err))
  }
  return out
}

export async function processImage(
  deps: WorkerDeps,
  row: Row,
  original: string,
  work: string,
  format: ImageFormat,
): Promise<Processed> {
  const limits = imageLimitsFromEnv(limitsOf(deps))
  const input = format === 'bmp' ? await bmpToPng(deps, original, work, limits) : original
  let dims: { width: number; height: number }
  let pages: number
  try {
    dims = await vipsDimensions(input)
    pages = await vipsPages(input)
  } catch (err) {
    throw new MediaError(UNREADABLE, String(err))
  }
  if (!(dims.width > 0 && dims.height > 0))
    throw new MediaError('La imagen no tiene dimensiones válidas')
  // Solo GIF/WebP se conservan animados; de un TIFF/HEIC con varias imágenes, la primera.
  const animated = (format === 'gif' || format === 'webp') && pages > 1
  // SEC-09: por la CABECERA, antes de decodificar (una bomba de descompresión no llega a
  // ocupar memoria).
  const tooBig = imageLimitError({ ...dims, pages: animated ? pages : 1 }, limits)
  if (tooBig) throw new MediaError(tooBig)
  const main = path.join(work, 'image.webp')
  const thumb = path.join(work, 'thumb.webp')
  // vipsthumbnail aplica la orientación EXIF, solo reduce (`>`) y convierte a sRGB; `keep=icc`
  // descarta EXIF/XMP/IPTC (GPS, cámara, fecha) y conserva solo el perfil de color.
  try {
    await run(
      'vipsthumbnail',
      [input, '--size', `${THUMB_MAX}x${THUMB_MAX}>`, '-o', `${thumb}[Q=76,keep=icc,effort=4]`],
      { timeoutMs: 120_000, signal: deps.signal },
    )
  } catch (err) {
    throw new MediaError('No se pudo convertir la imagen', String(err))
  }

  // Moderación ANTES de crear nada público: la miniatura y, en animaciones, hasta 4 cuadros más.
  let verdict: ModerationVerdict | null = null
  if (needsModeration(deps, row)) {
    const frames: (() => Promise<Uint8Array>)[] = [() => frameRgb(thumb, { signal: deps.signal })]
    if (animated) {
      const sampled = new Set(sampleTimes(pages, 5).map((p) => Math.min(pages - 1, Math.round(p))))
      sampled.delete(0)
      for (const page of sampled) {
        frames.push(async () => {
          const file = path.join(work, `page-${page}.webp`)
          await run(
            'vipsthumbnail',
            [
              `${input}[page=${page}]`,
              '--size',
              `${THUMB_MAX}x${THUMB_MAX}>`,
              '-o',
              `${file}[Q=76]`,
            ],
            { timeoutMs: 60_000, signal: deps.signal },
          )
          return frameRgb(file, { signal: deps.signal })
        })
      }
    }
    verdict = (await classify(deps, 'image', frames)).verdict
    // solo la alta confianza oculta la foto; el resto se publica (con alerta si aplica).
    if (verdict.status === 'rejected') {
      return quarantine(deps, row, thumb, verdict, { ...dims, durationMs: null })
    }
  }

  try {
    await run(
      'vipsthumbnail',
      [
        animated ? `${input}[n=-1]` : input,
        '--size',
        `${IMAGE_MAX}x${IMAGE_MAX}>`,
        '-o',
        `${main}[Q=82,keep=icc,effort=4]`,
      ],
      { timeoutMs: 180_000, signal: deps.signal },
    )
  } catch (err) {
    throw new MediaError('No se pudo convertir la imagen', String(err))
  }
  const out = await vipsDimensions(main)
  const base = dirOf(row)
  const mainKey = `${base}/image.webp`
  let variants: StoredMediaVariant[]
  try {
    variants = await createWidthVariants(deps, {
      input: main,
      src: out,
      key: mainKey,
      work,
      animated,
    })
  } catch (err) {
    if (deps.signal?.aborted) throw err
    throw new MediaError('No se pudo convertir la imagen', String(err))
  }
  const mainStored = await deps.storage.putFile(mainKey, main, 'image/webp', {
    move: true,
  })
  await deps.storage.putFile(`${base}/thumb.webp`, thumb, 'image/webp', { move: true })
  return {
    storageKey: mainStored.key,
    thumbKey: `${base}/thumb.webp`,
    posterKey: null,
    whatsappKey: null,
    variants: withOriginal(variants, { key: mainKey, ...out }),
    hlsKey: null,
    // Sin `[n=-1]` vipsheader lee solo el primer cuadro: alto de un cuadro también en animados.
    width: out.width,
    height: out.height,
    durationMs: null,
    outputBytes: mainStored.size,
    ...approvedFields(row, verdict),
  }
}
