import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  MediaUploadResult,
  Paginated,
  PropertyDetail,
  PropertyListItem,
  PropertyMedia,
  PublicProperty,
  PublicPropertyPage,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createMemoryQueue,
  MEDIA_JOB_NAMES,
  type MemoryQueue,
} from '../../../src/integrations/runtime'
import { processVariantsJob, scanBackfill } from '../../../src/media-worker/backfill'
import { processMediaJob, type WorkerDeps } from '../../../src/media-worker/processor'
import { cleanupMedia } from '../../../src/modules/property-media/service'
import { planWhatsappVideos, usableMediaUrls } from '../../../src/modules/property-media/whatsapp'
import {
  buildIntApp,
  Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
} from '../../support/int-app'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let queue: MemoryQueue
let work: string

const has = (cmd: string, arg: string) => {
  try {
    execFileSync(cmd, [arg], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const HAS_FFMPEG = has('ffmpeg', '-version') && has('ffprobe', '-version')
const HAS_VIPS = has('vips', '--version')

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)
/** Cabecera MP4 válida (caja ftyp) pero sin pistas: pasa la firma y falla al procesar. */
const FAKE_MP4 = Uint8Array.from([
  ...[0, 0, 0, 0x18],
  ...Buffer.from('ftypisom'),
  ...[0, 0, 2, 0],
  ...Buffer.from('isomiso2'),
  ...new Array(64).fill(0),
])

const b64 = (s: string) => Buffer.from(s).toString('base64')
const tus = { 'Tus-Resumable': '1.0.0' }

async function tusCreate(c: Client, size: number, name: string, type: string) {
  return c.call('POST', '/v1/properties/media/uploads', {
    headers: {
      ...tus,
      'Upload-Length': String(size),
      'Upload-Metadata': `filename ${b64(name)},filetype ${b64(type)}`,
    },
  })
}

/** Subida tus completa en partes de `chunk` bytes; devuelve el id. */
async function tusUpload(c: Client, bytes: Uint8Array, name: string, type: string, chunk = 1024) {
  const created = await tusCreate(c, bytes.length, name, type)
  expect(created.status).toBe(201)
  const location = created.headers.get('location') ?? ''
  expect(location).toMatch(/^uploads\/[a-f0-9]{32}$/)
  const id = location.split('/').pop() as string
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const part = bytes.subarray(offset, Math.min(bytes.length, offset + chunk))
    const res = await c.call('PATCH', `/v1/properties/media/uploads/${id}`, {
      headers: {
        ...tus,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      },
      raw: part,
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('upload-offset')).toBe(String(offset + part.length))
  }
  return id
}

const workerDeps = (): WorkerDeps => ({
  env: {
    MEDIA_VIDEO_PRESET: 'ultrafast',
    MEDIA_VIDEO_CRF: 30,
    MEDIA_FFMPEG_THREADS: 0,
    MEDIA_TMP_DIR: work,
  },
  logger: t.deps.logger,
  storage: t.deps.storage,
  withSystem: (fn) => t.deps.data.withSystem(fn),
  hdrTonemap: false,
})

const base = {
  title: 'Casa con video del patio',
  propertyType: 'house',
  operationType: 'sale',
  price: 750_000_000,
  city: 'Medellín',
  state: 'Antioquia',
}

beforeAll(async () => {
  t = await buildIntApp()
  queue = createMemoryQueue({ autoRun: false })
  t.deps.integrations.queue = queue
  work = await mkdtemp(path.join(tmpdir(), 'inmo-media-work-'))
  A = await registerTenant(t.app)
  B = await registerTenant(t.app)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await rm(work, { recursive: true, force: true })
  await t.close()
})

describe('subida reanudable (tus)', () => {
  it('crea, reanuda (HEAD), completa de forma idempotente y encola el procesamiento', async () => {
    queue.clear()
    const bytes = new Uint8Array(3000).fill(7)
    bytes.set(FAKE_MP4)
    const created = await tusCreate(A.client, bytes.length, 'recorrido.mp4', 'video/mp4')
    const id = (created.headers.get('location') ?? '').split('/').pop() as string
    // Primera parte y "corte de red": HEAD informa cuánto llegó y se continúa desde ahí.
    await A.client.call('PATCH', `/v1/properties/media/uploads/${id}`, {
      headers: {
        ...tus,
        'Upload-Offset': '0',
        'Content-Type': 'application/offset+octet-stream',
      },
      raw: bytes.subarray(0, 1200),
    })
    const head = await A.client.call('HEAD', `/v1/properties/media/uploads/${id}`, {
      headers: tus,
    })
    expect(head.status).toBe(200)
    expect(head.headers.get('upload-offset')).toBe('1200')
    expect(head.headers.get('upload-length')).toBe('3000')

    // Completar antes de terminar → 409.
    const early = await A.client.post('/v1/properties/media/complete', { uploadId: id })
    expect(early.status).toBe(409)

    const rest = await A.client.call('PATCH', `/v1/properties/media/uploads/${id}`, {
      headers: {
        ...tus,
        'Upload-Offset': '1200',
        'Content-Type': 'application/offset+octet-stream',
      },
      raw: bytes.subarray(1200),
    })
    expect(rest.status).toBe(204)

    const done = await A.client.post<PropertyMedia>('/v1/properties/media/complete', {
      uploadId: id,
    })
    expect(done.status).toBe(201)
    expect(done.body.data).toMatchObject({
      kind: 'video',
      status: 'processing',
      mimeType: 'video/mp4',
      sizeBytes: 3000,
      originalName: 'recorrido.mp4',
      progress: 0,
    })
    expect(done.body.data.url).toBe(
      `/media/${A.tenantId}/properties/${done.body.data.id}/video.mp4`,
    )
    // El original quedó en el storage del tenant (no servido aún como versión principal).
    const source = path.join(
      t.storageRoot,
      A.tenantId,
      'properties',
      done.body.data.id,
      'source.mp4',
    )
    expect(existsSync(source)).toBe(true)
    expect(queue.pending.map((j) => j.name)).toEqual([MEDIA_JOB_NAMES.video])
    expect(queue.pending[0]?.data).toEqual({ mediaId: done.body.data.id, tenantId: A.tenantId })

    const again = await A.client.post<PropertyMedia>('/v1/properties/media/complete', {
      uploadId: id,
    })
    expect(again.status).toBe(200)
    expect(again.body.data.id).toBe(done.body.data.id)
  })

  it('valida tipo, tamaño y firma real; las subidas de otro tenant son invisibles', async () => {
    expect((await tusCreate(A.client, 10, 'virus.exe', 'application/x-msdownload')).status).toBe(
      415,
    )
    const big = await tusCreate(A.client, 30 * 1024 * 1024, 'foto.jpg', 'image/jpeg')
    expect(big.status).toBe(413)
    expect(big.body.error.message).toContain('25 MB')
    expect((await tusCreate(A.client, 3 * 1024 * 1024 * 1024, 'v.mp4', 'video/mp4')).status).toBe(
      413,
    )

    // HEIC sin tipo declarado (Windows/Chrome) se reconoce por extensión.
    expect((await tusCreate(A.client, 100, 'IMG_0001.HEIC', '')).status).toBe(201)

    // Contenido HTML disfrazado de PNG → 415 al completar y se borra.
    const fake = await tusUpload(
      A.client,
      new TextEncoder().encode('<html>no soy una foto</html>'),
      'foto.png',
      'image/png',
    )
    expect((await A.client.post('/v1/properties/media/complete', { uploadId: fake })).status).toBe(
      415,
    )

    // Otro tenant no ve ni continúa la subida.
    const mine = await tusCreate(A.client, 50, 'a.png', 'image/png')
    const id = (mine.headers.get('location') ?? '').split('/').pop() as string
    const headB = await B.client.call('HEAD', `/v1/properties/media/uploads/${id}`, {
      headers: tus,
    })
    expect(headB.status).toBe(404)
    const patchB = await B.client.call('PATCH', `/v1/properties/media/uploads/${id}`, {
      headers: {
        ...tus,
        'Upload-Offset': '0',
        'Content-Type': 'application/offset+octet-stream',
      },
      raw: PNG,
    })
    expect(patchB.status).toBe(404)
    expect((await B.client.post('/v1/properties/media/complete', { uploadId: id })).status).toBe(
      404,
    )
    // GET de una subida (descarga) no está permitido.
    expect((await A.client.get(`/v1/properties/media/uploads/${id}`)).status).toBe(404)
  })

  it('solo lectura no puede subir; sin sesión → 401', async () => {
    const ro = new Client(t.app)
    await ro.signIn('consulta@caribe-hogar.test', 'Lectura123!Dev')
    expect((await tusCreate(ro, 10, 'a.png', 'image/png')).status).toBe(403)
    expect((await tusCreate(new Client(t.app), 10, 'a.png', 'image/png')).status).toBe(401)
  })
})

describe('subida simple, estado, reintento y descarte', () => {
  it('multipart registra la foto en procesamiento; estado aislado por tenant', async () => {
    queue.clear()
    const form = new FormData()
    form.set('file', new File([PNG], 'foto.png', { type: 'image/png' }))
    const up = await A.client.call<MediaUploadResult>('POST', '/v1/properties/media', { form })
    expect(up.status).toBe(201)
    expect(up.body.data.url).toMatch(
      new RegExp(`^/media/${A.tenantId}/properties/[0-9a-f-]{36}/image\\.webp$`),
    )
    expect(up.body.data.media?.status).toBe('processing')
    expect(queue.pending.map((j) => j.name)).toEqual([MEDIA_JOB_NAMES.image])

    const id = up.body.data.media?.id as string
    const mine = await A.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${id}`)
    expect(mine.body.data.map((m) => m.id)).toEqual([id])
    const other = await B.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${id}`)
    expect(other.body.data).toEqual([])
    expect((await A.client.get('/v1/properties/media?ids=no-es-uuid')).status).toBe(400)
  })

  it('archivo dañado → failed con mensaje; reintento; descarte (no si está en uso)', async () => {
    queue.clear()
    const id = await tusUpload(A.client, FAKE_MP4, 'dañado.mp4', 'video/mp4')
    const media = (
      await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
    ).body.data
    const result = await processMediaJob(workerDeps(), { mediaId: media.id, tenantId: A.tenantId })
    expect(result).toBe('failed')
    const [failed] = (await A.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${media.id}`))
      .body.data
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toMatch(/video/i)

    // Reintento: vuelve a `processing` y se encola de nuevo.
    queue.clear()
    const retry = await A.client.post<PropertyMedia>(`/v1/properties/media/${media.id}/retry`)
    expect(retry.status).toBe(200)
    expect(retry.body.data.status).toBe('processing')
    expect(queue.pending).toHaveLength(1)
    expect((await B.client.post(`/v1/properties/media/${media.id}/retry`)).status).toBe(404)

    // En uso por una propiedad → 409; libre → se borra con su original.
    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      videos: [media.url],
    })
    expect(p.status).toBe(201)
    expect((await A.client.del(`/v1/properties/media/${media.id}`)).status).toBe(409)
    await A.client.patch(`/v1/properties/${p.body.data.id}`, { videos: [] })
    const del = await A.client.del(`/v1/properties/media/${media.id}`)
    expect(del.body.data).toEqual({ id: media.id, deleted: true })
    expect(
      existsSync(path.join(t.storageRoot, A.tenantId, 'properties', media.id, 'source.mp4')),
    ).toBe(false)
  })
})

describe.skipIf(!HAS_FFMPEG)('procesamiento de video (ffmpeg)', () => {
  it('convierte a MP4 H.264 ≤ 1080p con póster, miniatura, duración y versión para WhatsApp', async () => {
    const src = path.join(work, 'fuente.mov')
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=2560x1440:rate=30',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000',
      '-t',
      '2',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-metadata',
      'location=+06.2442-075.5812/',
      src,
    ])
    queue.clear()
    const id = await tusUpload(
      A.client,
      readFileSync(src),
      'patio.mov',
      'video/quicktime',
      64 * 1024,
    )
    const media = (
      await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
    ).body.data
    expect(await processMediaJob(workerDeps(), { mediaId: media.id, tenantId: A.tenantId })).toBe(
      'ready',
    )

    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      videos: [media.url],
      images: ['/media/seed/casa-exterior-01.webp'],
    })
    const [m] = p.body.data.media
    expect(m).toMatchObject({
      id: media.id,
      status: 'ready',
      width: 1920,
      height: 1080,
      progress: 100,
      error: null,
    })
    expect(m?.durationMs).toBeGreaterThan(1500)
    expect(m?.posterUrl).toMatch(/poster\.webp$/)
    expect(m?.thumbUrl).toMatch(/thumb\.webp$/)
    // Video pequeño: la propia versión principal sirve para WhatsApp.
    expect(m?.whatsappUrl).toBe(m?.url)
    // Video adaptativo (HLS fMP4) y póster por anchos.
    expect(m?.hlsUrl).toMatch(/\/hls-[0-9a-f]{8}\/master\.m3u8$/)
    // Las versiones del póster las hace libvips (en la imagen `media` siempre está).
    if (HAS_VIPS) expect(m?.variants.map((v) => v.width)).toEqual([320, 480, 640, 960, 1280])

    const out = path.join(t.storageRoot, A.tenantId, 'properties', media.id)
    expect(existsSync(path.join(out, 'video.mp4'))).toBe(true)
    expect(existsSync(path.join(out, 'source.mov'))).toBe(false)
    const probe = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        path.join(out, 'video.mp4'),
      ]).toString(),
    ) as {
      streams: { codec_name: string; codec_type: string }[]
      format: { tags?: Record<string, string> }
    }
    expect(probe.streams.map((s) => s.codec_name).sort()).toEqual(['aac', 'h264'])
    expect(JSON.stringify(probe.format.tags ?? {})).not.toContain('6.2442')
    // `+faststart`: el índice (moov) va antes de los datos (mdat).
    const head = readFileSync(path.join(out, 'video.mp4')).subarray(0, 4096).toString('latin1')
    expect(head.indexOf('moov')).toBeGreaterThan(-1)
    expect(head.indexOf('moov')).toBeLessThan(
      head.indexOf('mdat') === -1 ? Infinity : head.indexOf('mdat'),
    )

    // Range: 206 con Content-Range, y 304 con el ETag.
    const full = await t.app.request(m?.url ?? '')
    expect(full.status).toBe(200)
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    const size = Number(full.headers.get('content-length'))
    await full.arrayBuffer()
    const part = await t.app.request(m?.url ?? '', { headers: { Range: 'bytes=0-1023' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 0-1023/${size}`)
    expect((await part.arrayBuffer()).byteLength).toBe(1024)
    const etag = full.headers.get('etag') ?? ''
    expect((await t.app.request(m?.url ?? '', { headers: { 'If-None-Match': etag } })).status).toBe(
      304,
    )

    // HLS: playlist maestra con las 4 calidades (1080p sin agrandar), segmentos fMP4 con Range.
    const master = await t.app.request(m?.hlsUrl ?? '')
    expect(master.status).toBe(200)
    expect(master.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
    const masterText = await master.text()
    expect(masterText.match(/RESOLUTION=\d+x\d+/g)).toEqual([
      'RESOLUTION=640x360',
      'RESOLUTION=960x540',
      'RESOLUTION=1280x720',
      'RESOLUTION=1920x1080',
    ])
    const hlsKey = (m?.hlsUrl ?? '').replace(/^\/media\//, '')
    const hlsDir = path.join(t.storageRoot, path.posix.dirname(hlsKey))
    const low = readFileSync(path.join(hlsDir, '360p', 'index.m3u8'), 'utf8')
    expect(low).toContain('#EXT-X-MAP:URI=')
    expect(low).toContain('#EXT-X-PLAYLIST-TYPE:VOD')
    const segment = readdirSync(path.join(hlsDir, '360p')).find((f) => f.endsWith('.m4s'))
    const segUrl = `${path.posix.dirname(m?.hlsUrl ?? '')}/360p/${segment}`
    const seg = await t.app.request(segUrl, { headers: { Range: 'bytes=0-99' } })
    expect(seg.status).toBe(206)
    expect(seg.headers.get('content-type')).toBe('video/iso.segment')
    expect((await seg.arrayBuffer()).byteLength).toBe(100)

    // Catálogo público: el video listo aparece con su póster.
    const slug = A.tenantSlug
    const pub = await new Client(t.app).get<PublicProperty>(
      `/public/catalog/${slug}/properties/${p.body.data.id}`,
    )
    expect(pub.status).toBe(200)
    expect(pub.body.data.videos).toEqual([media.url])
    expect(pub.body.data.media[0]).toMatchObject({
      kind: 'video',
      posterUrl: m?.posterUrl,
      hlsUrl: m?.hlsUrl,
      variants: m?.variants,
    })
    expect(JSON.stringify(pub.body.data.media)).not.toContain('originalName')

    // Al borrar la propiedad se borran todas las versiones.
    expect((await A.client.del(`/v1/properties/${p.body.data.id}`)).status).toBe(200)
    expect(existsSync(path.join(out, 'video.mp4'))).toBe(false)
    expect(existsSync(path.join(out, 'poster.webp'))).toBe(false)
    expect(existsSync(path.join(out, 'thumb.webp'))).toBe(false)
    expect(existsSync(path.join(out, 'poster-480.webp'))).toBe(false)
    expect(existsSync(hlsDir)).toBe(false)
  }, 180_000)

  it('video que no cabe en WhatsApp: versión ligera aparte, más pequeña que el tope', async () => {
    const src = path.join(work, 'ruido.mp4')
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1920x1080:rate=30,noise=alls=30:allf=t',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=500:sample_rate=48000',
      '-t',
      '4',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      src,
    ])
    const id = await tusUpload(A.client, readFileSync(src), 'ruido.mp4', 'video/mp4', 512 * 1024)
    const media = (
      await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
    ).body.data
    const target = 400_000
    expect(
      await processMediaJob(
        { ...workerDeps(), whatsappTargetBytes: target },
        { mediaId: media.id, tenantId: A.tenantId },
      ),
    ).toBe('ready')
    const [m] = (await A.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${media.id}`)).body
      .data
    expect(m?.outputBytes).toBeGreaterThan(target)
    expect(m?.whatsappUrl).toMatch(/whatsapp\.mp4$/)
    const wa = path.join(t.storageRoot, A.tenantId, 'properties', media.id, 'whatsapp.mp4')
    expect(readFileSync(wa).byteLength).toBeLessThanOrEqual(target)
    const height = execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=height',
      '-of',
      'csv=p=0',
      wa,
    ])
      .toString()
      .trim()
    expect(Number(height)).toBeLessThanOrEqual(720)
  }, 120_000)

  it('un video en procesamiento no sale en el catálogo público', async () => {
    const id = await tusUpload(A.client, FAKE_MP4, 'pendiente.mp4', 'video/mp4')
    const media = (
      await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
    ).body.data
    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      videos: [media.url],
      images: ['/media/seed/casa-exterior-01.webp'],
    })
    expect(p.body.data.media[0]?.status).toBe('processing')
    const pub = await new Client(t.app).get<PublicProperty>(
      `/public/catalog/${A.tenantSlug}/properties/${p.body.data.id}`,
    )
    expect(pub.body.data.videos).toEqual([])
  })
})

describe.skipIf(!HAS_VIPS)('procesamiento de fotos (libvips)', () => {
  it('convierte a WebP con miniatura y sin metadatos', async () => {
    const form = new FormData()
    form.set('file', new File([PNG], 'foto.png', { type: 'image/png' }))
    const up = await A.client.call<MediaUploadResult>('POST', '/v1/properties/media', { form })
    const id = up.body.data.media?.id as string
    expect(await processMediaJob(workerDeps(), { mediaId: id, tenantId: A.tenantId })).toBe('ready')
    const [m] = (await A.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${id}`)).body.data
    expect(m).toMatchObject({ status: 'ready', width: 1, height: 1 })
    const served = await t.app.request(m?.url ?? '')
    expect(served.headers.get('content-type')).toBe('image/webp')
    // Más chica que 320 px: sin versiones extra (nunca se agranda), solo la principal.
    expect(m?.variants.map((v) => v.width)).toEqual([1])
  })

  it('versiones por ancho 320–1280 + la principal, nunca más grandes', async () => {
    const png = path.join(work, 'grande.png')
    execFileSync('vips', ['black', png, '1600', '1000', '--bands', '3'])
    const form = new FormData()
    form.set('file', new File([readFileSync(png)], 'grande.png', { type: 'image/png' }))
    const up = await A.client.call<MediaUploadResult>('POST', '/v1/properties/media', { form })
    const id = up.body.data.media?.id as string
    expect(await processMediaJob(workerDeps(), { mediaId: id, tenantId: A.tenantId })).toBe('ready')
    const [m] = (await A.client.get<PropertyMedia[]>(`/v1/properties/media?ids=${id}`)).body.data
    expect(m?.variants).toEqual([
      { url: expect.stringMatching(/image-320\.webp$/), width: 320, height: 200 },
      { url: expect.stringMatching(/image-480\.webp$/), width: 480, height: 300 },
      { url: expect.stringMatching(/image-640\.webp$/), width: 640, height: 400 },
      { url: expect.stringMatching(/image-960\.webp$/), width: 960, height: 600 },
      { url: expect.stringMatching(/image-1280\.webp$/), width: 1280, height: 800 },
      { url: m?.url, width: 1600, height: 1000 },
    ])
    const small = await t.app.request(m?.variants[0]?.url ?? '')
    expect(small.status).toBe(200)
    expect(small.headers.get('content-type')).toBe('image/webp')
  })

  it('relleno: genera las versiones de una foto heredada del seed (compartidas entre tenants)', async () => {
    const seedDir = path.join(t.storageRoot, 'seed')
    await mkdir(seedDir, { recursive: true })
    execFileSync('vips', [
      'black',
      path.join(seedDir, 'relleno-vips.webp'),
      '1280',
      '854',
      '--bands',
      '3',
    ])
    const url = '/media/seed/relleno-vips.webp'
    for (const tenant of [A, B])
      await tenant.client.post('/v1/properties', { ...base, images: [url] })
    const scan = await scanBackfill(backfillDeps())
    const mine = scan.jobs.filter(
      (j) => [A.tenantId, B.tenantId].includes(j.tenantId) && j.kind === 'image',
    )
    expect(mine.length).toBeGreaterThanOrEqual(2)
    for (const j of mine) expect(await processVariantsJob(backfillDeps(), j)).not.toBe('failed')
    const list = await A.client.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=100')
    const item = list.body.data.items.find((p) => p.images[0] === url)
    expect(item?.media[0]?.variants.map((v) => v.width)).toEqual([320, 480, 640, 960, 1280])
    expect(item?.media[0]?.thumbUrl).toBe('/media/seed/variants/relleno-vips-640.webp')
    expect(existsSync(path.join(seedDir, 'variants', 'relleno-vips-320.webp'))).toBe(true)
    // Idempotente: otra pasada no vuelve a encolar esas fotos.
    const again = await scanBackfill(backfillDeps())
    expect(again.jobs.some((j) => mine.some((x) => x.mediaId === j.mediaId))).toBe(false)
    // Borrar la propiedad de A no toca los archivos del seed (los usa B).
    if (item) await A.client.del(`/v1/properties/${item.id}`)
    expect(existsSync(path.join(seedDir, 'variants', 'relleno-vips-320.webp'))).toBe(true)
  })
})

const backfillDeps = () => ({
  env: workerDeps().env,
  logger: t.deps.logger,
  storage: t.deps.storage,
  withSystem: t.deps.data.withSystem.bind(t.deps.data),
})

describe('versiones livianas en la API (sin herramientas)', () => {
  it('relleno: registra las fotos heredadas sin fila (seed y propias), nunca ajenas ni externas', async () => {
    const seedDir = path.join(t.storageRoot, 'seed')
    await mkdir(seedDir, { recursive: true })
    await writeFile(path.join(seedDir, 'heredada-a.webp'), PNG)
    const own = `${A.tenantId}/properties/heredada.png`
    await mkdir(path.join(t.storageRoot, A.tenantId, 'properties'), { recursive: true })
    await writeFile(path.join(t.storageRoot, own), PNG)
    const images = [
      '/media/seed/heredada-a.webp',
      `/media/${own}`,
      `/media/${B.tenantId}/properties/ajena.png`,
      'https://fotos.example.com/externa.jpg',
      '/media/seed/no-existe.webp',
    ]
    await A.client.post('/v1/properties', { ...base, images })
    const scan = await scanBackfill(backfillDeps())
    const rows = await t.su`
      select url, status, kind, storage_key from public.property_media
      where tenant_id = ${A.tenantId} and url = any(${images}) order by url`
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { url: `/media/${own}`, status: 'ready', kind: 'image', storage_key: own },
      {
        url: '/media/seed/heredada-a.webp',
        status: 'ready',
        kind: 'image',
        storage_key: 'seed/heredada-a.webp',
      },
    ])
    expect(scan.skipped).toBeGreaterThanOrEqual(3)
    expect(scan.jobs.filter((j) => j.tenantId === A.tenantId).length).toBeGreaterThanOrEqual(2)
    // Segunda pasada: nada nuevo que registrar.
    await scanBackfill(backfillDeps())
    const rows2 = await t.su`select 1 from public.property_media
      where tenant_id = ${A.tenantId} and url = any(${images})`
    expect(rows2.length).toBe(2)
  })

  it('lista, detalle y catálogo exponen las versiones; al borrar se van las propias y el HLS', async () => {
    const id = await tusUpload(A.client, FAKE_MP4, 'con-hls.mp4', 'video/mp4')
    const video = (
      await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
    ).body.data
    const dir = `${A.tenantId}/properties/${video.id}`
    const hls = `${dir}/hls-0a1b2c3d`
    const files = [
      'video.mp4',
      'poster.webp',
      'poster-320.webp',
      'hls-0a1b2c3d/master.m3u8',
      'hls-0a1b2c3d/360p/index.m3u8',
      'hls-0a1b2c3d/360p/seg_000.m4s',
    ]
    for (const f of files) {
      await mkdir(path.dirname(path.join(t.storageRoot, dir, f)), { recursive: true })
      await writeFile(path.join(t.storageRoot, dir, f), 'x')
    }
    const posterVariants = [
      { key: `${dir}/poster-320.webp`, width: 320, height: 180 },
      { key: `${dir}/poster.webp`, width: 1280, height: 720 },
    ]
    await t.su`update public.property_media set status = 'ready', moderation_status = 'approved',
      storage_key = ${`${dir}/video.mp4`}, poster_key = ${`${dir}/poster.webp`},
      hls_key = ${`${hls}/master.m3u8`}, variants = ${t.su.json(posterVariants)}
      where id = ${video.id}`
    const seedImage = '/media/seed/casa-exterior-01.webp'
    const seedVariants = [
      { key: 'seed/variants/casa-exterior-01-640.webp', width: 640, height: 427 },
      { key: 'seed/variants/casa-exterior-01-320.webp', width: 320, height: 213 },
      { key: 'seed/casa-exterior-01.webp', width: 1280, height: 854 },
    ]
    await t.su`insert into public.property_media
      (tenant_id, kind, status, url, storage_key, mime_type, size_bytes, variants)
      values (${A.tenantId}, 'image', 'ready', ${seedImage}, 'seed/casa-exterior-01.webp',
        'image/webp', 1, ${t.su.json(seedVariants)})
      on conflict (tenant_id, url) do update set variants = excluded.variants`
    const p = await A.client.post<PropertyDetail>('/v1/properties', {
      ...base,
      status: 'active',
      images: [seedImage],
      videos: [video.url],
    })
    const detail = p.body.data
    const img = detail.media.find((x) => x.url === seedImage)
    // De menor a mayor (aunque se guarden en otro orden).
    expect(img?.variants.map((v) => v.width)).toEqual([320, 640, 1280])
    expect(img?.variants[0]?.url).toBe('/media/seed/variants/casa-exterior-01-320.webp')
    const vid = detail.media.find((x) => x.url === video.url)
    expect(vid?.hlsUrl).toBe(`/media/${hls}/master.m3u8`)
    expect(vid?.variants.map((v) => v.width)).toEqual([320, 1280])

    const list = await A.client.get<Paginated<PropertyListItem>>('/v1/properties?pageSize=100')
    const item = list.body.data.items.find((x) => x.id === detail.id)
    expect(item?.media.find((x) => x.url === seedImage)?.variants.length).toBe(3)

    const pubList = await new Client(t.app).get<PublicPropertyPage>(
      `/public/catalog/${A.tenantSlug}/properties?pageSize=24`,
    )
    const card = pubList.body.data.items.find((x) => x.id === detail.id)
    expect(card?.coverVariants.map((v) => v.width)).toEqual([320, 640, 1280])
    const pub = await new Client(t.app).get<PublicProperty>(
      `/public/catalog/${A.tenantSlug}/properties/${detail.id}`,
    )
    expect(pub.body.data.media.find((x) => x.kind === 'video')?.hlsUrl).toBe(vid?.hlsUrl)

    // Borrar la propiedad: se van el video, sus versiones y TODO el HLS; el seed queda.
    expect((await A.client.del(`/v1/properties/${detail.id}`)).status).toBe(200)
    expect(existsSync(path.join(t.storageRoot, dir, 'poster-320.webp'))).toBe(false)
    expect(existsSync(path.join(t.storageRoot, hls))).toBe(false)
    expect(existsSync(path.join(t.storageRoot, dir, 'video.mp4'))).toBe(false)
  })
})

describe('WhatsApp y mantenimiento', () => {
  async function registered(name: string) {
    const id = await tusUpload(A.client, FAKE_MP4, name, 'video/mp4')
    return (await A.client.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id }))
      .body.data
  }

  it('bot: versión ligera si existe, enlace si no cabe, nada si se procesa; heredadas tal cual', async () => {
    const light = await registered('liviano.mp4')
    const heavy = await registered('pesado.mp4')
    const pending = await registered('pendiente.mp4')
    await t.su`update public.property_media set status = 'ready', moderation_status = 'approved',
      whatsapp_key = storage_key
      where id = ${light.id}`
    await t.su`update public.property_media set status = 'ready', moderation_status = 'approved',
      whatsapp_key = null
      where id = ${heavy.id}`
    const abs = (u: string) => `https://app.test/api${u}`
    const plan = await t.deps.data.withSystem((tx) =>
      planWhatsappVideos(
        tx,
        t.deps.storage,
        A.tenantId,
        [abs(light.url), abs(heavy.url), abs(pending.url), 'https://youtu.be/legado'],
        abs,
      ),
    )
    expect(plan.send).toEqual([light.url, 'https://youtu.be/legado'])
    expect(plan.links).toEqual([abs(heavy.url)])
    const usable = await t.deps.data.withSystem((tx) =>
      usableMediaUrls(tx, A.tenantId, [light.url, pending.url, '/media/seed/x.webp']),
    )
    expect([...usable]).toEqual([light.url, '/media/seed/x.webp'])
  })

  it('limpieza: borra archivos huérfanos de más de 24 h y conserva los usados', async () => {
    const orphan = await registered('huerfano.mp4')
    const used = await registered('usado.mp4')
    await A.client.post('/v1/properties', { ...base, videos: [used.url] })
    // Envejece los registros (sin el trigger que fija updated_at = now()).
    await t.su.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update public.property_media set updated_at = now() - interval '2 days'
        where id in (${orphan.id}, ${used.id})`
    })
    const source = (id: string) =>
      path.join(t.storageRoot, A.tenantId, 'properties', id, 'source.mp4')
    expect(existsSync(source(orphan.id))).toBe(true)
    const res = await cleanupMedia(t.deps, null, new Date())
    expect(res.orphans).toBeGreaterThanOrEqual(1)
    expect(existsSync(source(orphan.id))).toBe(false)
    expect(existsSync(source(used.id))).toBe(true)
    const rows =
      await t.su`select id from public.property_media where id in (${orphan.id}, ${used.id})`
    expect(rows.map((r) => r.id)).toEqual([used.id])
  })
})
