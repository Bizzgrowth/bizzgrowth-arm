import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/context'
import { createLocalStorage } from '../../src/integrations/storage/local'
import { createMediaSigner } from '../../src/lib/media-access'
import { errorHandler } from '../../src/middleware/error-handler'
import { mediaRoutes, parseRange } from '../../src/routes/media'

describe('parseRange', () => {
  it('rangos válidos', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=990-5000', 1000)).toEqual({ start: 990, end: 999 })
  })
  it('insatisfacibles e inválidos', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=50-10', 1000)).toBe('unsatisfiable')
    expect(parseRange('bytes=0-1,5-9', 1000)).toBeNull()
    expect(parseRange('items=0-1', 1000)).toBeNull()
    expect(parseRange(undefined, 1000)).toBeNull()
  })
})

describe('GET/HEAD /media/* (Range, ETag)', () => {
  let root: string
  let app: Hono<AppEnv>
  const bytes = Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 256))
  const tenant = '00000000-0000-4000-8000-0000000000a1'
  const mediaId = '11111111-1111-4111-8111-111111111111'
  const url = `/media/${tenant}/properties/${mediaId}/video.mp4`
  const signer = createMediaSigner('s'.repeat(32), 3600)
  const PRIVATE = [
    `properties/${mediaId}/source.jpg`,
    'documents/d1.pdf',
    'escalations/e1.png',
    'whatsapp/w1.ogg',
  ]

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'inmo-media-route-'))
    // Públicos: video de una propiedad y una lista HLS. Privados: original con EXIF, documento,
    // adjunto de escalación y audio de WhatsApp. Internos: subida tus a medias.
    for (const rel of [
      `${tenant}/properties/${mediaId}/video.mp4`,
      `${tenant}/properties/${mediaId}/hls/master.m3u8`,
      '.tus/abc',
      'otra-cosa/x.webp',
      ...PRIVATE.map((p) => `${tenant}/${p}`),
    ]) {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
      await writeFile(path.join(root, rel), bytes)
    }
    app = new Hono<AppEnv>()
    app.onError(errorHandler(console as never))
    app.route(
      '/media',
      mediaRoutes({ storage: createLocalStorage({ root, publicUrl: '/media' }) }, { signer }),
    )
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  const NOT_FOUND = {
    success: false,
    error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
  }

  it('200 completo con Accept-Ranges, ETag y caché', async () => {
    const res = await app.request(url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/mp4')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-length')).toBe('2048')
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/)
    expect(res.headers.get('cache-control')).toContain('immutable')
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true)
  })

  it('privados (originales, documentos, adjuntos, WhatsApp) → 404 genérico sin sesión ni firma', async () => {
    for (const rel of PRIVATE) {
      const res = await app.request(`/media/${tenant}/${rel}`)
      expect(res.status, rel).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
  })

  it('URL firmada vigente abre el privado (private, no-store); vencida, ajena o alterada → 404', async () => {
    const key = `${tenant}/escalations/e1.png`
    const ok = await app.request(`/media/${key}?${signer.query(key)}`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('private, no-store')
    expect(ok.headers.get('cross-origin-resource-policy')).toBe('same-origin')

    const old = signer.query(key, Date.now() - 2 * 3600_000)
    const other = signer.query(`${tenant}/documents/d1.pdf`)
    const forged = signer.query(key).replace(/sig=./, 'sig=A')
    const foreign = createMediaSigner('x'.repeat(32), 3600).query(key)
    for (const q of [old, other, forged, foreign, 'exp=99999999999&sig=x']) {
      const res = await app.request(`/media/${key}?${q}`)
      expect(res.status, q).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    // Los originales nunca, ni con firma.
    const source = `${tenant}/properties/${mediaId}/source.jpg`
    expect((await app.request(`/media/${source}?${signer.query(source)}`)).status).toBe(404)
  })

  it('lista blanca: carpetas internas y rutas no reconocidas → 404 aunque el archivo exista', async () => {
    for (const p of ['/media/.tus/abc', '/media/otra-cosa/x.webp', '/media/%E0%A4%A']) {
      const res = await app.request(p)
      expect(res.status, p).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
  })

  it('HLS: la lista .m3u8 sale con su tipo MIME', async () => {
    const res = await app.request(`/media/${tenant}/properties/${mediaId}/hls/master.m3u8`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
  })

  it('206 parcial con Content-Range exacto', async () => {
    const res = await app.request(url, { headers: { Range: 'bytes=100-199' } })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 100-199/2048')
    expect(res.headers.get('content-length')).toBe('100')
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes.subarray(100, 200))).toBe(true)
    const tail = await app.request(url, { headers: { Range: 'bytes=-48' } })
    expect(tail.headers.get('content-range')).toBe('bytes 2000-2047/2048')
  })

  it('416 fuera de rango, 304 con If-None-Match, If-Range distinto → completo', async () => {
    const bad = await app.request(url, { headers: { Range: 'bytes=5000-' } })
    expect(bad.status).toBe(416)
    expect(bad.headers.get('content-range')).toBe('bytes */2048')
    const etag = (await app.request(url, { method: 'HEAD' })).headers.get('etag') ?? ''
    expect((await app.request(url, { headers: { 'If-None-Match': etag } })).status).toBe(304)
    const stale = await app.request(url, {
      headers: { Range: 'bytes=0-9', 'If-Range': '"otro"' },
    })
    expect(stale.status).toBe(200)
  })

  it('HEAD sin cuerpo y 404 para inexistentes o rutas inseguras', async () => {
    const head = await app.request(url, { method: 'HEAD', headers: { Range: 'bytes=0-9' } })
    expect(head.status).toBe(206)
    expect(head.headers.get('content-length')).toBe('10')
    expect((await head.arrayBuffer()).byteLength).toBe(0)
    expect((await app.request(`/media/${tenant}/properties/${mediaId}/no-existe.mp4`)).status).toBe(
      404,
    )
    expect((await app.request('/media/..%2F..%2Fetc%2Fpasswd')).status).toBe(404)
  })
})
