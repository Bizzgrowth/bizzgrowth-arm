import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '../../src/config/env'
import { createIntegrationsRuntime } from '../../src/integrations/runtime'
import { checkMediaUrl, safeDownload } from '../../src/integrations/runtime-media'
import { createLocalStorage } from '../../src/integrations/storage/local'
import { createEvolutionProvider } from '../../src/integrations/whatsapp/evolution'
import { ProviderError } from '../../src/integrations/whatsapp/types'
import { webhookNet } from '../../src/modules/webhooks-out/ssrf'
import { testEnv } from '../../src/test-env'

/*
 * SEC-06: `loadMedia` (fotos de propiedades que el bot envía por WhatsApp/Meta/Twilio/Evolution,
 * RAG) solo lee el almacenamiento del PROPIO tenant o del seed, y las URL
 * externas pasan la misma protección SSRF que los webhooks salientes.
 */

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const M = '33333333-3333-4333-8333-333333333333'
const STRICT = { allowLocal: false }
const LOCAL = { allowLocal: true }

let root: string
let storage: ReturnType<typeof createLocalStorage>
let server: Server
let base: string

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'inmo-sec06-'))
  storage = createLocalStorage({ root, publicUrl: '/media' })
  await storage.put(`${A}/properties/${M}/image.webp`, new Uint8Array([1, 2, 3]), 'image/webp')
  await storage.put(`${B}/properties/${M}/image.webp`, new Uint8Array([9, 9]), 'image/webp')
  await storage.put(`${A}/documents/${M}.pdf`, new Uint8Array([4]), 'application/pdf')
  await storage.put('seed/apto-1.webp', new Uint8Array([5, 6]), 'image/webp')
  server = createServer((req, res) => {
    if (req.url === '/foto.jpg') {
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.end(Buffer.from([0xff, 0xd8, 0xff, 1]))
    } else if (req.url === '/redirige') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' })
      res.end()
    } else if (req.url === '/grande') {
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.end(Buffer.alloc(2048))
    } else {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((r) => server.close(r))
  await rm(root, { recursive: true, force: true })
})

describe('checkMediaUrl', () => {
  const check = (url: string, allowPrivate = false) =>
    checkMediaUrl(storage, { tenantId: A, allowPrivate }, url, STRICT)

  it('acepta el storage propio y el seed (relativa o absoluta, URL canónica)', () => {
    expect(check(`/media/${A}/properties/${M}/image.webp`)).toMatchObject({
      ok: true,
      kind: 'storage',
      url: `/media/${A}/properties/${M}/image.webp`,
    })
    // Un host ajeno con la ruta de nuestro storage se normaliza a nuestra URL.
    expect(check(`https://evil.test/api/media/${A}/properties/${M}/image.webp`)).toMatchObject({
      ok: true,
      url: `/media/${A}/properties/${M}/image.webp`,
    })
    expect(check('/media/seed/apto-1.webp')).toMatchObject({ ok: true, kind: 'storage' })
  })

  it('rechaza otro tenant, originales, rutas raras y lo privado (salvo que se pida)', () => {
    expect(check(`/media/${B}/properties/${M}/image.webp`)).toEqual({
      ok: false,
      reason: 'other_tenant',
    })
    expect(check(`/media/${B}/documents/${M}.pdf`, true)).toMatchObject({ ok: false })
    expect(check(`/media/${A}/properties/${M}/source.jpg`)).toEqual({ ok: false, reason: 'denied' })
    expect(check(`/media/${A}/documents/${M}.pdf`)).toEqual({ ok: false, reason: 'private' })
    expect(check(`/media/${A}/documents/${M}.pdf`, true)).toMatchObject({ ok: true })
    // Lectura interna (carpeta no pública del propio tenant), nunca originales con EXIF.
    expect(check(`/media/${A}/privado/foto-1.jpg`)).toEqual({ ok: false, reason: 'denied' })
    expect(check(`/media/${A}/privado/foto-1.jpg`, true)).toMatchObject({ ok: true })
    expect(check(`/media/${A}/properties/${M}/source.jpg`, true)).toEqual({
      ok: false,
      reason: 'denied',
    })
    expect(check(`/media/${B}/privado/foto-1.jpg`, true)).toMatchObject({ ok: false })
    expect(check('/media/../etc/passwd')).toMatchObject({ ok: false })
    expect(check('file:///etc/passwd')).toEqual({ ok: false, reason: 'invalid' })
    expect(check('data:image/png;base64,AAAA')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('URL externa: solo https pública (sin IP interna, metadatos, credenciales ni nombres internos)', () => {
    expect(check('https://cdn.example.com/foto.jpg')).toMatchObject({ ok: true, kind: 'external' })
    for (const bad of [
      'http://cdn.example.com/foto.jpg',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.5/x.jpg',
      'https://127.0.0.1/x.jpg',
      'https://localhost/x.jpg',
      'https://api.internal/x.jpg',
      'https://user:pass@cdn.example.com/x.jpg',
      'https://inmobiliaria-api/x.jpg',
    ]) {
      expect(check(bad), bad).toEqual({ ok: false, reason: 'unsafe_url' })
    }
  })
})

describe('safeDownload (misma protección SSRF que los webhooks salientes)', () => {
  const opts = (policy = LOCAL, maxBytes = 1024) => ({ policy, maxBytes, timeoutMs: 5000 })

  it('descarga con la IP validada; sin desarrollo local, loopback está prohibido', async () => {
    expect(await safeDownload(`${base}/foto.jpg`, opts())).toMatchObject({ mimeType: 'image/jpeg' })
    expect(await safeDownload(`${base}/foto.jpg`, opts(STRICT))).toBeNull()
  })

  it('no sigue redirecciones ni pasa del tope de bytes', async () => {
    expect(await safeDownload(`${base}/redirige`, opts())).toBeNull()
    expect(await safeDownload(`${base}/grande`, opts(LOCAL, 1024))).toBeNull()
    expect(await safeDownload(`${base}/no-existe`, opts())).toBeNull()
  })

  it('un dominio que resuelve a una IP privada se rechaza antes de conectar', async () => {
    const original = webhookNet.resolve
    webhookNet.resolve = async () => [{ address: '10.1.2.3', family: 4 }]
    try {
      expect(await safeDownload('https://fotos.example.com/x.jpg', opts(STRICT))).toBeNull()
    } finally {
      webhookNet.resolve = original
    }
  })
})

describe('runtime.loadMedia exige el tenant', () => {
  const env = loadEnv({ ...testEnv, NODE_ENV: 'test' })
  const runtime = () =>
    createIntegrationsRuntime({ env, storage, logger: pino({ level: 'silent' }) })

  it('lee lo propio y el seed; nunca otro tenant ni una URL interna', async () => {
    const rt = runtime()
    const own = await rt.loadMedia(`/media/${A}/properties/${M}/image.webp`, { tenantId: A })
    expect(own?.data).toEqual(new Uint8Array([1, 2, 3]))
    expect(own?.mimeType).toBe('image/webp')
    expect(await rt.loadMedia('/media/seed/apto-1.webp', { tenantId: A })).not.toBeNull()
    expect(await rt.loadMedia(`/media/${B}/properties/${M}/image.webp`, { tenantId: A })).toBeNull()
    expect(await rt.loadMedia('http://169.254.169.254/latest', { tenantId: A })).toBeNull()
    expect(await rt.loadMedia(`/media/${A}/documents/${M}.pdf`, { tenantId: A })).toBeNull()
    expect(
      await rt.loadMedia(`/media/${A}/documents/${M}.pdf`, { tenantId: A, allowPrivate: true }),
    ).not.toBeNull()
  })

  it('Evolution no reenvía al servidor de Evolution una URL que no pudo cargar', async () => {
    const calls: string[] = []
    const rt = runtime()
    const provider = createEvolutionProvider(
      {
        apiUrl: 'http://evo.test',
        apiKey: 'evo-key-1234',
        instanceName: 'inst',
        loadMedia: (url) => rt.loadMedia(url, { tenantId: A }),
      },
      async (input) => {
        calls.push(String(input))
        return new Response(JSON.stringify({ key: { id: 'X' } }), { status: 200 })
      },
    )
    await expect(
      provider.sendMedia('+573001234567', { url: 'http://10.0.0.7/interno.jpg', type: 'image' }),
    ).rejects.toBeInstanceOf(ProviderError)
    await expect(
      provider.sendMedia('+573001234567', {
        url: `/media/${B}/properties/${M}/image.webp`,
        type: 'image',
      }),
    ).rejects.toBeInstanceOf(ProviderError)
    expect(calls).toEqual([])
    await provider.sendMedia('+573001234567', {
      url: `/media/${A}/properties/${M}/image.webp`,
      type: 'image',
    })
    expect(calls).toHaveLength(1)
  })
})
