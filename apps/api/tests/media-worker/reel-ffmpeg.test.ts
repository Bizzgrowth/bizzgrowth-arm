import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLogger } from '../../src/lib/logger'
import {
  FONT_FILES,
  ffmpegHasDrawtext,
  type ReelDeps,
  renderReel,
} from '../../src/media-worker/reel'
import { REEL, type ReelJob, reelOutputKey } from '../../src/media-worker/reel/plan'
import { MediaError } from '../../src/media-worker/tools'

/*
 * Video para estados con ffmpeg REAL (se omite si el equipo no tiene ffmpeg/ffprobe, como las
 * demás pruebas de conversión): 2 fotos de prueba (JPEG y PNG generadas con `testsrc`) → MP4 9:16 de
 * 15 s, H.264 + AAC, `moov` al inicio (faststart) y < 16 MB. Con `drawtext` y una fuente disponible
 * también lleva los textos (en la imagen del servicio: Plus Jakarta Sans en /opt/fonts).
 */

const has = (cmd: string) => {
  try {
    execFileSync(cmd, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const HAS_FFMPEG = has('ffmpeg') && has('ffprobe')

const T = '11111111-1111-4111-8111-111111111111'
const V = '33333333-3333-4333-8333-333333333333'

/** Una fuente para la prueba: las del servicio o una del sistema copiada con esos nombres. */
async function fontsFor(work: string): Promise<string | null> {
  const own = process.env.MEDIA_FONTS_DIR ?? '/opt/fonts'
  if (Object.values(FONT_FILES).every((f) => existsSync(path.join(own, f)))) return own
  const system = [
    'C:/Windows/Fonts/arialbd.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  ].find((f) => existsSync(f))
  if (!system) return null
  const dir = path.join(work, 'fuentes')
  await mkdir(dir, { recursive: true })
  for (const f of Object.values(FONT_FILES)) await copyFile(system, path.join(dir, f))
  return dir
}

describe.skipIf(!HAS_FFMPEG)('video para estados con ffmpeg real ', () => {
  let work = ''
  let deps: ReelDeps
  const files = new Map<string, string>()
  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'reel-'))
    const src = path.join(work, 'origen')
    await mkdir(src)
    const make = (name: string, pattern: string, codec: string[]) => {
      const out = path.join(src, name)
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `${pattern}=size=1280x960:rate=1`,
        '-frames:v',
        '1',
        ...codec,
        '-y',
        out,
      ])
      return out
    }
    // Nombres «image.webp» con otro contenido: el demuxer sale de la firma, no de la extensión.
    files.set(`${T}/properties/a/image.webp`, make('a.jpg', 'testsrc', ['-c:v', 'mjpeg']))
    files.set(`${T}/properties/b/image.webp`, make('b.png', 'testsrc2', ['-c:v', 'png']))
    files.set(`${T}/branding/logo.png`, make('logo.png', 'smptebars', ['-c:v', 'png']))
    deps = {
      env: {
        MEDIA_VIDEO_PRESET: 'superfast',
        MEDIA_VIDEO_CRF: 28,
        MEDIA_FFMPEG_THREADS: 0,
        MEDIA_TMP_DIR: work,
      },
      logger: createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' } as never, 'test'),
      storage: {
        toLocalFile: async (key: string) => {
          const p = files.get(key)
          if (!p) throw new Error(`Archivo no encontrado: ${key}`)
          return { path: p, cleanup: async () => {} }
        },
      } as unknown as ReelDeps['storage'],
      fontsDir: await fontsFor(work),
      drawtext: await ffmpegHasDrawtext(),
    }
  })
  afterAll(async () => {
    await rm(work, { recursive: true, force: true })
  })

  const job = (over: Partial<ReelJob> = {}): ReelJob => ({
    videoId: V,
    tenantId: T,
    photos: [`${T}/properties/a/image.webp`, `${T}/properties/b/image.webp`],
    logo: `${T}/branding/logo.png`,
    seconds: 15,
    texts: {
      kicker: 'En venta · Apartamento',
      title: 'Apartamento Mirador',
      price: '$450.000.000',
      zone: 'Chapinero · Bogotá',
      facts: '3 hab. · 2 baños · 85 m²',
      highlight: "¡Estrena! 100% 'listo'",
      cta: 'Agenda tu visita',
    },
    output: reelOutputKey(T, V),
    ...over,
  })

  it('2 fotos → MP4 9:16 de 15 s, H.264 + AAC, faststart y < 16 MB', async () => {
    const dir = await mkdtemp(path.join(work, 'job-'))
    const out = await renderReel(deps, job(), dir)
    expect(out.sizeBytes).toBeLessThanOrEqual(REEL.targetBytes)
    expect((await stat(out.path)).size).toBe(out.sizeBytes)
    expect(out.texts).toBe(Boolean(deps.drawtext && deps.fontsDir))
    const probe = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        out.path,
      ]).toString(),
    ) as { format: { duration: string }; streams: Record<string, unknown>[] }
    const video = probe.streams.find((s) => s.codec_type === 'video')
    const audio = probe.streams.find((s) => s.codec_type === 'audio')
    expect(video).toMatchObject({
      codec_name: 'h264',
      width: 1080,
      height: 1920,
      pix_fmt: 'yuv420p',
      profile: 'High',
    })
    expect(audio).toMatchObject({ codec_name: 'aac' })
    expect(Number(probe.format.duration)).toBeGreaterThan(14.5)
    expect(Number(probe.format.duration)).toBeLessThan(15.6)
    // faststart: el índice (moov) va antes de los datos (mdat) para que WhatsApp lo reproduzca ya.
    const bytes = await readFile(out.path)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  }, 240_000)

  it('sin fotos legibles: falla con un motivo claro (no un error interno)', async () => {
    const dir = await mkdtemp(path.join(work, 'job-'))
    await expect(
      renderReel(deps, job({ photos: [`${T}/properties/x/image.webp`] }), dir),
    ).rejects.toBeInstanceOf(MediaError)
  })
})
