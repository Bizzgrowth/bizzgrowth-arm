import { describe, expect, it } from 'vitest'
import {
  bmpDimensions,
  imageLimitError,
  imageLimitsFromEnv,
  parseRate,
  sniffContainer,
  videoLimitError,
  videoLimitsFromEnv,
  videoTimeoutMs,
} from '../../src/media-worker/limits'
import {
  decide,
  nsfwProbability,
  sampleTimes,
  toTensorData,
} from '../../src/media-worker/moderation'
import { bmp24, bmpHeaderOnly, gradient, tiffHeaderOnly } from '../support/image-builders'

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p)] : p)))
const pad = (b: Uint8Array, n = 600) => {
  const out = new Uint8Array(Math.max(n, b.length))
  out.set(b)
  return out
}

describe('SEC-08: el contenedor se decide por la firma real', () => {
  it('reconoce fotos', () => {
    expect(sniffContainer(pad(bytes([0xff, 0xd8, 0xff, 0xe0])))).toEqual({
      kind: 'image',
      format: 'jpeg',
    })
    expect(sniffContainer(pad(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])))).toEqual({
      kind: 'image',
      format: 'png',
    })
    expect(sniffContainer(pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP')))).toEqual({
      kind: 'image',
      format: 'webp',
    })
    expect(sniffContainer(pad(bytes('GIF89a')))).toEqual({ kind: 'image', format: 'gif' })
    expect(sniffContainer(pad(bytes([0, 0, 0, 0x18], 'ftypheic')))).toEqual({
      kind: 'image',
      format: 'heic',
    })
    // AVIF, TIFF y BMP (la misma tabla de firmas que la API y la web).
    expect(sniffContainer(pad(bytes([0, 0, 0, 0x18], 'ftypavif')))).toEqual({
      kind: 'image',
      format: 'avif',
    })
    expect(sniffContainer(tiffHeaderOnly(10, 10))).toEqual({ kind: 'image', format: 'tiff' })
    expect(sniffContainer(bmp24(2, 2, gradient(2, 2)))).toEqual({ kind: 'image', format: 'bmp' })
    // JPEG XL no se admite: no es foto ni video.
    expect(sniffContainer(pad(bytes([0xff, 0x0a])))).toBeNull()
  })

  it('reconoce videos y fuerza su demuxer', () => {
    expect(sniffContainer(pad(bytes([0, 0, 0, 0x18], 'ftypisom')))).toEqual({
      kind: 'video',
      demuxer: 'mov',
    })
    expect(sniffContainer(pad(bytes([0x1a, 0x45, 0xdf, 0xa3])))).toEqual({
      kind: 'video',
      demuxer: 'matroska',
    })
    expect(sniffContainer(pad(bytes('RIFF', [0, 0, 0, 0], 'AVI ')))).toEqual({
      kind: 'video',
      demuxer: 'avi',
    })
    expect(sniffContainer(pad(bytes([0, 0, 1, 0xba])))).toEqual({ kind: 'video', demuxer: 'mpeg' })
    expect(sniffContainer(pad(bytes([0x30, 0x26, 0xb2, 0x75])))).toEqual({
      kind: 'video',
      demuxer: 'asf',
    })
    const ts = new Uint8Array(600)
    ts[0] = 0x47
    ts[188] = 0x47
    ts[376] = 0x47
    expect(sniffContainer(ts)).toEqual({ kind: 'video', demuxer: 'mpegts' })
  })

  it('MOV antiguo sin ftyp: exige dos átomos válidos', () => {
    // wide (8) + mdat
    const mov = pad(bytes([0, 0, 0, 8], 'wide', [0, 0, 0, 0x10], 'mdat'))
    expect(sniffContainer(mov)).toEqual({ kind: 'video', demuxer: 'mov' })
    // "free" seguido de basura (antes bastaba con el nombre del átomo)
    expect(sniffContainer(pad(bytes([0, 0, 0, 8], 'free', 'basura!!')))).toBeNull()
  })

  it('rechaza listas de reproducción y texto disfrazados de video', () => {
    expect(sniffContainer(pad(bytes('#EXTM3U\n#EXT-X-VERSION:3\nfile:///etc/passwd\n')))).toBeNull()
    expect(
      sniffContainer(pad(bytes("ffconcat version 1.0\nfile '/data/storage/otro/video.mp4'\n"))),
    ).toBeNull()
    // Un 0x47 suelto (TS laxo de antes) ya no basta.
    const fakeTs = pad(bytes('xxxx', [0x47], 'resto'))
    expect(sniffContainer(fakeTs)).toBeNull()
    expect(sniffContainer(bytes('corto'))).toBeNull()
  })
})

describe('SEC-09: límites', () => {
  const img = imageLimitsFromEnv({ MEDIA_IMAGE_MAX_MEGAPIXELS: 100 })
  it('fotos: megapíxeles, lado mayor y animaciones', () => {
    expect(imageLimitError({ width: 4032, height: 3024, pages: 1 }, img)).toBeNull()
    expect(imageLimitError({ width: 50_000, height: 50_000, pages: 1 }, img)).toMatch(
      /demasiado grande/,
    )
    expect(imageLimitError({ width: 1, height: 40_000, pages: 1 }, img)).toMatch(/demasiado grande/)
    expect(imageLimitError({ width: 1000, height: 1000, pages: 300 }, img)).toBeNull()
    expect(imageLimitError({ width: 2000, height: 2000, pages: 500 }, img)).toMatch(/animación/)
    // 1 × 1 px con miles de cuadros también es una bomba.
    expect(imageLimitError({ width: 1, height: 1, pages: 1001 }, img)).toMatch(/animación/)
  })

  it('BMP: dimensiones por la cabecera (libvips no lo abre; se comprueba antes de ffmpeg)', () => {
    expect(bmpDimensions(bmp24(7, 5, gradient(7, 5)))).toEqual({ width: 7, height: 5 })
    expect(bmpDimensions(bmpHeaderOnly(30_000, 30_000))).toEqual({ width: 30_000, height: 30_000 })
    // Alto negativo = de arriba abajo: el tamaño es el mismo.
    expect(bmpDimensions(bmpHeaderOnly(100, -80))).toEqual({ width: 100, height: 80 })
    expect(bmpDimensions(bytes('BMxx'))).toBeNull()
    expect(
      imageLimitError(
        {
          ...(bmpDimensions(bmpHeaderOnly(30_000, 30_000)) as { width: number; height: number }),
          pages: 1,
        },
        img,
      ),
    ).toMatch(/demasiado grande/)
  })

  const vid = videoLimitsFromEnv({
    MEDIA_VIDEO_MAX_SECONDS: 1800,
    MEDIA_VIDEO_MAX_SIDE: 8192,
    MEDIA_VIDEO_MAX_FRAMES: 216_000,
  })
  it('videos: duración, resolución y cuadros', () => {
    expect(videoLimitError({ durationSec: 60, width: 3840, height: 2160, fps: 60 }, vid)).toBeNull()
    expect(videoLimitError({ durationSec: 4000, width: 1920, height: 1080, fps: 30 }, vid)).toMatch(
      /largo/,
    )
    expect(videoLimitError({ durationSec: 10, width: 16_000, height: 9000, fps: 30 }, vid)).toMatch(
      /resolución/,
    )
    expect(videoLimitError({ durationSec: 1700, width: 1280, height: 720, fps: 240 }, vid)).toMatch(
      /cuadros/,
    )
    expect(videoLimitError({ durationSec: 1, width: 640, height: 360, fps: 100_000 }, vid)).toMatch(
      /cuadros/,
    )
  })

  it('tiempo máximo de una conversión: max(10 min, 6 × duración)', () => {
    expect(videoTimeoutMs(30)).toBe(600_000)
    expect(videoTimeoutMs(600)).toBe(3_600_000)
  })

  it('lee la tasa de cuadros de ffprobe', () => {
    expect(parseRate('30000/1001')).toBeCloseTo(29.97, 2)
    expect(parseRate('25')).toBe(25)
    expect(parseRate('0/0')).toBeNull()
    expect(parseRate(undefined)).toBeNull()
  })
})

describe('moderación de multimedia: umbrales con salidas simuladas del modelo', () => {
  const t = { review: 0.4, reject: 0.8 }
  it.each([
    [0.05, 'approved'],
    [0.2, 'approved'],
    [0.39, 'approved'],
    [0.4, 'approved'],
    [0.79, 'approved'],
    [0.8, 'rejected'],
    [0.95, 'rejected'],
  ] as const)('probabilidad %s → %s', (score, status) => {
    expect(decide(score, t, 'image').status).toBe(status)
  })

  it('Solo la alta confianza oculta; la franja media se publica con alerta', () => {
    expect(decide(0.1, t, 'image')).toMatchObject({ status: 'approved', alert: false })
    expect(decide(0.5, t, 'image')).toMatchObject({ status: 'approved', alert: true })
    expect(decide(0.9, t, 'image')).toMatchObject({ status: 'rejected', alert: true })
  })

  it('sin clasificador o sin cuadros analizables → se publica con alerta para la plataforma', () => {
    const v = decide(null, t, 'video')
    expect(v).toMatchObject({ status: 'approved', alert: true, reason: null })
    expect(decide(Number.NaN, t, 'image').status).toBe('approved')
  })

  it('mensajes claros para la inmobiliaria', () => {
    // lo adulto de alta confianza impide publicar la propiedad hasta quitarlo.
    expect(decide(0.9, t, 'image').reason).toMatch(/La foto parece contenido para adultos/)
    expect(decide(0.9, t, 'image').reason).toMatch(
      /no se publica mientras la tenga\. Quítala o reemplázala y se publicará sola/,
    )
    expect(decide(0.9, t, 'video').reason).toMatch(/El video parece.*Quítalo o reemplázalo/)
    expect(decide(0.5, t, 'image').reason).toMatch(/Sigue publicada y la plataforma la revisará/)
    expect(decide(0.1, t, 'image').reason).toBeNull()
  })

  it('softmax de [nsfw, safe] y tensor normalizado a [-1, 1]', () => {
    expect(nsfwProbability([0, 0])).toBeCloseTo(0.5)
    expect(nsfwProbability([4, -4])).toBeGreaterThan(0.99)
    expect(nsfwProbability([-1000, 1000])).toBeCloseTo(0)
    const rgb = new Uint8Array(2 * 2 * 3).fill(255)
    rgb[0] = 0
    const data = toTensorData(rgb, 2)
    expect(data.length).toBe(12)
    expect(data[0]).toBe(-1)
    expect(data[1]).toBe(1)
    expect(() => toTensorData(new Uint8Array(5), 2)).toThrow()
  })

  it('cuadros repartidos del 5 % al 95 % del video', () => {
    expect(sampleTimes(100, 6).map((t) => Math.round(t))).toEqual([5, 23, 41, 59, 77, 95])
    expect(sampleTimes(10, 1)).toEqual([5])
    expect(sampleTimes(0, 6)).toEqual([0])
  })
})
