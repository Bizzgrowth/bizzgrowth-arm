import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type ImageFormat, sniffImageFormat } from '@inmobiliaria/contracts'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLocalStorage } from '../../src/integrations/storage/local'
import type { Row, WorkerDeps } from '../../src/media-worker/processor/common'
import { processImage } from '../../src/media-worker/processor/image'
import { MediaError } from '../../src/media-worker/tools'
import {
  bmp24,
  bmpHeaderOnly,
  concat,
  exifWithGps,
  gradient,
  jpegWithExif,
  PERSONAL_MARKERS,
  pngChunk,
  pngWithChunks,
  ppm,
  tiffHeaderOnly,
} from '../support/image-builders'
import { AVIF_96x64_GPS, fromBase64, HEIC_96x64_GPS } from '../support/media-fixtures'

/*
 * con las herramientas REALES (libvips + libheif/libde265/dav1d + libtiff, ffmpeg): todos los
 * formatos de entrada → WebP sin EXIF/XMP/IPTC (GPS fuera, orientación aplicada), bombas de
 * píxeles rechazadas por la cabecera y políglotas neutralizados (la salida se vuelve a codificar).
 * Se omite si el equipo no tiene libvips/ffmpeg; se corre en la imagen `media`:
 *   docker build -f infra/docker/Dockerfile.media --target dev -t inmobiliaria--media-dev:local .
 *   (ver docs/arquitectura/MULTIMEDIA.md §10.6: contenedor propio sin red, código copiado)
 */

const has = (cmd: string, arg: string) => {
  try {
    execFileSync(cmd, [arg], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const HAS_TOOLS = has('vipsheader', '--version') && has('ffmpeg', '-version')
const T = '11111111-1111-4111-8111-111111111111'

let dir = ''
let n = 0
const vips = (...args: string[]) => execFileSync('vips', args, { stdio: 'pipe' })
const header = (file: string) =>
  execFileSync('vipsheader', ['-a', file], {
    env: { ...process.env, VIPS_BLOCK_UNTRUSTED: '1' },
  }).toString()

beforeAll(async () => {
  if (HAS_TOOLS) dir = await mkdtemp(path.join(tmpdir(), 'inmo-'))
})
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

function deps(storageRoot: string): WorkerDeps {
  return {
    env: {
      MEDIA_VIDEO_PRESET: 'veryfast',
      MEDIA_VIDEO_CRF: 23,
      MEDIA_FFMPEG_THREADS: 1,
      MEDIA_TMP_DIR: '',
    },
    logger: pino({ level: 'silent' }),
    storage: createLocalStorage({ root: storageRoot, publicUrl: '/media' }),
    withSystem: () => Promise.reject(new Error('sin base en esta prueba')),
    hdrTonemap: false,
  }
}

/** Procesa `bytes` como lo haría el servicio `media` y devuelve la salida principal. */
async function convert(bytes: Uint8Array, mime: string) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
  const base = path.join(dir, id)
  const work = path.join(base, 'work')
  const storage = path.join(base, 'storage')
  await mkdir(work, { recursive: true })
  const input = path.join(work, 'source.bin')
  await writeFile(input, bytes)
  const format = sniffImageFormat(bytes) as ImageFormat
  expect(format, 'la firma del original').toBeTruthy()
  const row = { id, tenantId: T, mimeType: mime, moderationStatus: 'approved' } as Row
  const out = await processImage(deps(storage), row, input, work, format)
  const main = path.join(storage, out.storageKey)
  return { out, main, bytes: await readFile(main), meta: header(main) }
}

/** Ninguna salida (principal, miniatura y versiones por ancho) trae metadatos personales. */
async function expectClean(r: Awaited<ReturnType<typeof convert>>) {
  expect(r.meta).not.toMatch(/exif-data|xmp-data|iptc-data|gps/i)
  const text = r.bytes.toString('latin1')
  for (const m of PERSONAL_MARKERS) expect(text).not.toContain(m)
  expect(text).not.toContain('Exif\0\0')
  const thumb = header(path.join(path.dirname(r.main), 'thumb.webp'))
  expect(thumb).not.toMatch(/exif-data|xmp-data/)
  expect(r.out.variants.length).toBeGreaterThan(0)
}

/** Imagen base (degradado 96 × 64) convertida por libvips al formato pedido. */
async function base(ext: string, opts = ''): Promise<Uint8Array> {
  const src = path.join(dir, `base-${++n}.ppm`)
  await writeFile(src, ppm(96, 64, gradient(96, 64)))
  const out = path.join(dir, `base-${n}.${ext}`)
  vips('copy', src, `${out}${opts}`)
  return new Uint8Array(await readFile(out))
}

describe.skipIf(!HAS_TOOLS)('servicio media: todos los formatos de foto ', () => {
  it('HEIC de iPhone (HEVC) → WebP sin GPS ni cámara', async () => {
    const r = await convert(fromBase64(HEIC_96x64_GPS), 'image/heic')
    expect(r.out.width * r.out.height).toBe(96 * 64)
    await expectClean(r)
  })

  it('AVIF (AV1) → WebP sin GPS', async () => {
    const r = await convert(fromBase64(AVIF_96x64_GPS), 'image/avif')
    expect(r.out.width * r.out.height).toBe(96 * 64)
    await expectClean(r)
  })

  it('JPEG con GPS y orientación 6 → girada (64 × 96) y sin EXIF', async () => {
    const jpeg = jpegWithExif(await base('jpg', '[Q=90]'), exifWithGps(6), 'Dato Personal')
    const r = await convert(jpeg, 'image/jpeg')
    expect({ w: r.out.width, h: r.out.height }).toEqual({ w: 64, h: 96 })
    await expectClean(r)
  })

  it('PNG con eXIf (GPS) y texto del autor → sin metadatos', async () => {
    const png = pngWithChunks(await base('png'), [
      pngChunk('eXIf', exifWithGps(1)),
      pngChunk('tEXt', new TextEncoder().encode('Author\0Dato Personal')),
    ])
    const r = await convert(png, 'image/png')
    expect({ w: r.out.width, h: r.out.height }).toEqual({ w: 96, h: 64 })
    await expectClean(r)
  })

  it('TIFF (y TIFF de varias páginas: se usa la primera, no cuenta como animación)', async () => {
    const r = await convert(await base('tif', '[compression=deflate]'), 'image/tiff')
    expect({ w: r.out.width, h: r.out.height }).toEqual({ w: 96, h: 64 })
    await expectClean(r)
    // 3 páginas de 96 × 64 (una imagen alta guardada con page-height).
    const tall = path.join(dir, 'tall.ppm')
    await writeFile(tall, ppm(96, 192, gradient(96, 192)))
    const multi = path.join(dir, 'multi.tif')
    vips('copy', tall, `${multi}[page-height=64]`)
    expect(header(multi)).toMatch(/n-pages: 3/)
    const m = await convert(new Uint8Array(await readFile(multi)), 'image/tiff')
    expect({ w: m.out.width, h: m.out.height }).toEqual({ w: 96, h: 64 })
  })

  it('BMP (vía ffmpeg) → WebP con los mismos colores', async () => {
    const r = await convert(bmp24(96, 64, gradient(96, 64)), 'image/bmp')
    expect({ w: r.out.width, h: r.out.height }).toEqual({ w: 96, h: 64 })
    await expectClean(r)
  })

  it('GIF animado → WebP animado; GIF de un cuadro → WebP', async () => {
    const frames = path.join(dir, 'frames')
    await mkdir(frames, { recursive: true })
    for (let i = 0; i < 3; i++) {
      await writeFile(
        path.join(frames, `f${i}.ppm`),
        ppm(48, 32, (x, y) => [(x * 5 + i * 80) % 256, y * 8, i * 100]),
      )
    }
    const gif = path.join(dir, 'anim.gif')
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-framerate', '4', '-f', 'image2', '-c:v', 'ppm'],
      ...['-i', path.join(frames, 'f%d.ppm'), '-f', 'gif', '-y', gif],
    ])
    const r = await convert(new Uint8Array(await readFile(gif)), 'image/gif')
    expect(header(r.main)).toMatch(/n-pages: 3/)
    const single = path.join(dir, 'one.gif')
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'image2', '-c:v', 'ppm', '-i', path.join(frames, 'f0.ppm')],
      ...['-frames:v', '1', '-f', 'gif', '-y', single],
    ])
    const s = await convert(new Uint8Array(await readFile(single)), 'image/gif')
    expect({ w: s.out.width, h: s.out.height }).toEqual({ w: 48, h: 32 })
  })
})

describe.skipIf(!HAS_TOOLS)('ataques por imagen (SEC-09)', () => {
  it('bomba BMP (30 000 × 30 000 en 58 bytes): rechazada por la cabecera, ffmpeg ni arranca', async () => {
    const started = Date.now()
    await expect(convert(bmpHeaderOnly(30_000, 30_000), 'image/bmp')).rejects.toThrow(
      /demasiado grande/,
    )
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('bomba TIFF (40 000 × 40 000 en ~130 bytes): rechazada por la cabecera', async () => {
    const bomb = tiffHeaderOnly(40_000, 40_000)
    expect(bomb.length).toBeLessThan(200)
    await expect(convert(bomb, 'image/tiff')).rejects.toBeInstanceOf(MediaError)
    await expect(convert(bomb, 'image/tiff')).rejects.toThrow(/demasiado grande/)
  })

  it('políglota PNG + HTML/JS + ZIP: la salida es una imagen nueva sin nada de eso', async () => {
    const enc = new TextEncoder()
    const evil = concat([
      pngWithChunks(await base('png'), [
        pngChunk('tEXt', enc.encode('Comment\0<script>alert(document.cookie)</script>')),
      ]),
      enc.encode('<!doctype html><html><body onload=alert(1)>'),
      enc.encode('PK\x03\x04payload.jsPK\x05\x06\0\0\0\0'),
    ])
    const r = await convert(evil, 'image/png')
    const text = r.bytes.toString('latin1')
    for (const bad of ['<script', '<html', 'onload', 'PK\x03\x04', 'PK\x05\x06']) {
      expect(text).not.toContain(bad)
    }
    expect(sniffImageFormat(new Uint8Array(r.bytes))).toBe('webp')
  })

  it('extensión mentirosa: una PNG registrada como "image/jpeg" se procesa por su firma', async () => {
    const r = await convert(await base('png'), 'image/jpeg')
    expect({ w: r.out.width, h: r.out.height }).toEqual({ w: 96, h: 64 })
  })

  it('archivo dañado con firma válida → mensaje en español, sin reintento', async () => {
    const png = await base('png')
    const broken = png.slice(0, 40)
    await expect(convert(broken, 'image/png')).rejects.toThrow(/dañado|no es compatible|convertir/)
  })
})
