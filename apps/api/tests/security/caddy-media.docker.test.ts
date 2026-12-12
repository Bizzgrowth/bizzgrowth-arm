import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  mediaAccessOf,
  NEVER_PUBLIC_PATTERN,
  PUBLIC_MEDIA_PATTERNS,
} from '../../src/lib/media-access'
import { M, MEDIA_CORPUS, T, U } from '../support/media-corpus'

/*
 * Entrega por Caddy: la lista blanca de /media del Caddyfile es EXACTAMENTE la de la
 * API (`lib/media-access.ts`), y Caddy sirve con las mismas cabeceras (Range, ETag, inmutable,
 * MIME, noindex, CSP), deriva a la API todo lo demás y no devuelve index.html por un asset
 * inexistente.
 *
 * La primera parte (texto del Caddyfile) corre siempre. La segunda levanta la imagen web REAL
 * en Docker contra un almacenamiento de prueba y una API simulada (que se identifica con
 * `X-Upstream: api`): solo si se indica la imagen.
 *   docker build -f infra/docker/Dockerfile.web -t arm-web:entrega-test .
 *   CADDY_TEST_IMAGE=arm-web:entrega-test npx vitest run tests/security/caddy-media.docker.test.ts
 * (opcional CADDY_TEST_PORT, por defecto 18091 en 127.0.0.1).
 */

const run = promisify(execFile)
const CADDYFILE = path.resolve(import.meta.dirname, '../../../../infra/docker/Caddyfile')
const IMAGE = process.env.CADDY_TEST_IMAGE
const PORT = Number(process.env.CADDY_TEST_PORT ?? 18091)
const NAME = `inmo-entrega-caddy-test-${process.pid}`

describe('Caddyfile: lista blanca de /media idéntica a la de la API', () => {
  it('path_regexp y not path_regexp de @media_public = PUBLIC_MEDIA_PATTERNS / NEVER_PUBLIC_PATTERN', async () => {
    const text = await readFile(CADDYFILE, 'utf8')
    const expected = `^/media/(?:${PUBLIC_MEDIA_PATTERNS.map((p) => p.slice(1, -1)).join('|')})$`
    expect(text).toContain(`path_regexp media_public ${expected}\n`)
    expect(text).toContain(`not path_regexp ${NEVER_PUBLIC_PATTERN}\n`)
  })

  it('la expresión combinada clasifica el corpus igual que mediaAccessOf', () => {
    const combined = new RegExp(
      `^/media/(?:${PUBLIC_MEDIA_PATTERNS.map((p) => p.slice(1, -1)).join('|')})$`,
    )
    const never = new RegExp(NEVER_PUBLIC_PATTERN.replace('(?i)', ''), 'i')
    for (const [key, kind] of MEDIA_CORPUS) {
      const path = `/media/${key}`
      const caddyServes = combined.test(path) && !never.test(path)
      expect(caddyServes, key).toBe(kind === 'public')
      expect(mediaAccessOf(key).kind, key).toBe(kind)
    }
  })
})

describe.skipIf(!IMAGE)('Caddy real (imagen web) contra un almacenamiento de prueba', () => {
  let storage: string
  let stubDir: string
  const base = `http://127.0.0.1:${PORT}`
  const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251))
  const mp4 = `${T}/properties/${M}/video.mp4`

  const get = (p: string, headers: Record<string, string> = {}) =>
    fetch(`${base}${p}`, { headers, redirect: 'manual' })
  const fromApi = (res: Response) => res.headers.get('x-upstream') === 'api'

  beforeAll(async () => {
    storage = await mkdtemp(path.join(tmpdir(), 'inmo-caddy-media-'))
    // mkdtemp crea la carpeta 0700 y Caddy corre como `nobody`: en Linux no podría leerla.
    await chmod(storage, 0o755)
    for (const [key] of MEDIA_CORPUS) {
      if (!key || key.split('/').includes('..')) continue
      const file = path.join(storage, key)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(
        file,
        key.endsWith('.svg') ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : bytes,
      )
    }
    // API simulada (otro contenedor Caddy en una red propia, sin abrir puertos del equipo):
    // responde el 404 genérico de la API y un JSON con ETag para probar la revalidación.
    stubDir = await mkdtemp(path.join(tmpdir(), 'inmo-caddy-stub-'))
    await chmod(stubDir, 0o755)
    await writeFile(
      path.join(stubDir, 'Caddyfile'),
      [
        '{',
        '\tadmin off',
        '\tauto_https off',
        '}',
        ':9000 {',
        '\theader X-Upstream api',
        '\t@revalidated {',
        '\t\tpath /v1/etag',
        '\t\theader If-None-Match W/"abc"',
        '\t}',
        '\thandle @revalidated {',
        '\t\theader ETag W/"abc"',
        '\t\trespond 304',
        '\t}',
        '\thandle /v1/etag {',
        '\t\theader ETag W/"abc"',
        '\t\theader Cache-Control "private, no-cache"',
        '\t\theader Content-Type application/json',
        `\t\trespond \`{"success":true,"data":"${'x'.repeat(2000)}"}\` 200`,
        '\t}',
        '\thandle {',
        '\t\theader Content-Type application/json',
        '\t\trespond `{"success":false,"error":{"code":"NOT_FOUND","message":"Recurso no encontrado"}}` 404',
        '\t}',
        '}',
        '',
      ].join('\n'),
    )
    await run('docker', ['network', 'create', NAME])
    await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      `${NAME}-api`,
      '--network',
      NAME,
      '-v',
      `${stubDir}:/stub:ro`,
      IMAGE as string,
      'caddy',
      'run',
      '--config',
      '/stub/Caddyfile',
      '--adapter',
      'caddyfile',
    ])
    await run('docker', [
      'run',
      '-d',
      '--rm',
      '--name',
      NAME,
      '--network',
      NAME,
      '-p',
      `127.0.0.1:${PORT}:8080`,
      '-e',
      `API_UPSTREAM=${NAME}-api:9000`,
      '-v',
      `${storage}:/data/media:ro`,
      IMAGE as string,
    ])
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/healthz`)).ok) return
      } catch {
        // todavía arrancando
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error('Caddy no arrancó')
  }, 60_000)

  afterAll(async () => {
    await run('docker', ['rm', '-f', NAME, `${NAME}-api`]).catch(() => {})
    await run('docker', ['network', 'rm', NAME]).catch(() => {})
    for (const dir of [storage, stubDir]) if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('cada clave del corpus: Caddy sirve del disco SOLO lo público; lo demás va a la API', async () => {
    for (const [key, kind] of MEDIA_CORPUS) {
      if (!key || key.split('/').includes('..')) continue
      const res = await get(`/media/${key}`)
      if (kind === 'public') {
        expect(fromApi(res), key).toBe(false)
        expect(res.status, key).toBe(200)
      } else {
        expect(fromApi(res), key).toBe(true)
        expect(res.status, key).toBe(404)
      }
      await res.arrayBuffer()
    }
  })

  it('trucos de ruta (codificada, mayúsculas, traversal, query firmada, directorio) → API', async () => {
    const tricks = [
      `/media/${T}/properties/${M}/source%2Ejpg`,
      `/media/${T}/properties/${M}/sour%63e.jpg`,
      `/media/${T}/properties/${M}/SOURCE.JPG`,
      `/media/${T}/properties/${M}/hls%2F..%2F..%2Fdocuments%2Fx.pdf`,
      `/media/seed/..%2F${T}%2Fdocuments%2F${U}.pdf`,
      `/media/${T}/escalations/${U}.png?exp=9999999999&sig=${'a'.repeat(43)}`,
      `/media/${T}/properties/${M}/no-existe.webp`,
      `/media/${T}/properties/${M}/`,
      '/media/.tus/abc',
    ]
    for (const p of tricks) {
      const res = await get(p)
      expect(fromApi(res) || res.status === 404 || res.status === 400, p).toBe(true)
      expect(res.status, p).not.toBe(200)
      await res.arrayBuffer()
    }
    // Un archivo público con query (p. ej. ?v=) lo sigue sirviendo Caddy.
    const q = await get(`/media/${mp4}?v=1`)
    expect(fromApi(q)).toBe(false)
    expect(q.status).toBe(200)
    await q.arrayBuffer()
  })

  it('cabeceras de la multimedia pública: Range, ETag/304, inmutable, MIME, noindex, CSP, sin recomprimir', async () => {
    const full = await get(`/media/${mp4}`, { 'Accept-Encoding': 'gzip, br, zstd' })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('video/mp4')
    expect(full.headers.get('content-encoding')).toBeNull()
    expect(full.headers.get('content-length')).toBe(String(bytes.length))
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(full.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(full.headers.get('x-content-type-options')).toBe('nosniff')
    expect(full.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(full.headers.get('referrer-policy')).toBe('no-referrer')
    expect(full.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    expect(full.headers.get('last-modified')).toBeTruthy()
    const etag = full.headers.get('etag') ?? ''
    expect(etag).toMatch(/^"/)
    expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true)

    const part = await get(`/media/${mp4}`, { Range: 'bytes=100-199' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 100-199/${bytes.length}`)
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(100, 200))).toBe(true)

    const cached = await get(`/media/${mp4}`, { 'If-None-Match': etag })
    expect(cached.status).toBe(304)
    await cached.arrayBuffer()
    const bad = await get(`/media/${mp4}`, { Range: 'bytes=99999-' })
    expect(bad.status).toBe(416)
    await bad.arrayBuffer()
  })

  it('tipos MIME: HLS (.m3u8/.m4s), imágenes y SVG con CSP sandbox', async () => {
    const types: [string, string][] = [
      [`${T}/properties/${M}/hls/master.m3u8`, 'application/vnd.apple.mpegurl'],
      [`${T}/properties/${M}/hls/720p/seg-00001.m4s`, 'video/iso.segment'],
      [`${T}/properties/${M}/image.webp`, 'image/webp'],
      [`${T}/properties/${M}/image-640.avif`, 'image/avif'],
      ['placeholder/house-1.jpg', 'image/jpeg'],
      [`${T}/branding/logo-${U}.svg`, 'image/svg+xml'],
    ]
    for (const [key, type] of types) {
      const res = await get(`/media/${key}`, { 'Accept-Encoding': 'gzip' })
      expect(res.headers.get('content-type'), key).toBe(type)
      if (type !== 'image/svg+xml') expect(res.headers.get('content-encoding'), key).toBeNull()
      await res.arrayBuffer()
    }
    const svg = await get(`/media/${T}/branding/logo-${U}.svg`)
    expect(svg.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    )
    await svg.arrayBuffer()
  })

  it('Las fotos de inmuebles se indexan (Google Imágenes); videos y ejemplos, noindex', async () => {
    for (const key of [`${T}/properties/${M}/image.webp`, `${T}/properties/${M}/image-640.avif`]) {
      const res = await get(`/media/${key}`)
      expect(res.status, key).toBe(200)
      expect(res.headers.get('x-robots-tag'), key).toBeNull()
      await res.arrayBuffer()
    }
    for (const key of [
      `${T}/properties/${M}/hls/master.m3u8`,
      'placeholder/house-1.jpg',
      `${T}/branding/logo-${U}.svg`,
    ]) {
      const res = await get(`/media/${key}`)
      expect(res.headers.get('x-robots-tag'), key).toBe('noindex, nofollow')
      await res.arrayBuffer()
    }
  })

  it('assets: inexistente → 404 sin caché (nunca index.html); existentes precomprimidos e inmutables', async () => {
    const missing = await get('/assets/no-existe-123.js')
    expect(missing.status).toBe(404)
    expect(missing.headers.get('cache-control')).toBe('no-store')
    expect(missing.headers.get('content-type') ?? '').not.toContain('text/html')
    await missing.arrayBuffer()

    const html = await (await get('/')).text()
    // La página pública difiere su entrada (`data-entry`); el index.html usa `src`.
    const entry = /(?:src|data-entry)="(\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? ''
    expect(entry).not.toBe('')
    const br = await get(entry, { 'Accept-Encoding': 'br, gzip' })
    expect(br.status).toBe(200)
    expect(br.headers.get('content-encoding')).toBe('br')
    expect(br.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(br.headers.get('vary')).toContain('Accept-Encoding')
    await br.arrayBuffer()
    const gz = await get(entry, { 'Accept-Encoding': 'gzip' })
    expect(gz.headers.get('content-encoding')).toBe('gzip')
    await gz.arrayBuffer()
  })

  it('documento, sw.js y manifest: siempre se revalidan; sw.js es JavaScript', async () => {
    for (const p of ['/', '/index.html', '/sw.js', '/site.webmanifest', '/login']) {
      const res = await get(p)
      expect(res.status, p).toBe(200)
      expect(res.headers.get('cache-control'), p).toBe('no-cache')
      await res.arrayBuffer()
    }
    const sw = await get('/sw.js')
    expect(sw.headers.get('content-type')).toContain('javascript')
    expect(await sw.text()).not.toContain('__SW_')
    const doc = await get('/login')
    expect(doc.headers.get('content-security-policy')).toContain("worker-src 'self'")
    expect(doc.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(doc.headers.get('strict-transport-security')).toContain('max-age=')
    expect(doc.headers.get('server')).toBeNull()
    await doc.arrayBuffer()
  })

  it('ETag de la API atraviesa Caddy (con compresión) y el 304 funciona', async () => {
    const first = await get('/api/v1/etag', { 'Accept-Encoding': 'gzip' })
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag') ?? ''
    expect(etag).not.toBe('')
    await first.arrayBuffer()
    const again = await get('/api/v1/etag', { 'Accept-Encoding': 'gzip', 'If-None-Match': etag })
    expect(again.status).toBe(304)
    await again.arrayBuffer()
  })
})
