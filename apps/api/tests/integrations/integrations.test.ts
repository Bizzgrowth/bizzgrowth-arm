import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '../../src/config/env'
import {
  createEmailService,
  createMemoryTransport,
  smtpTransportFromEnv,
} from '../../src/integrations/email'
import {
  escapeHtml,
  invitationEmail,
  resetPasswordEmail,
} from '../../src/integrations/email/templates'
import {
  contentTypeOf,
  createStorageFromEnv,
  isSafeKey,
  matchesSignature,
} from '../../src/integrations/storage'
import { createLocalStorage } from '../../src/integrations/storage/local'
import { testEnv } from '../../src/test-env'

const silent = pino({ level: 'silent' })

describe('correo', () => {
  it('sin SMTP: "no configurado", sin lanzar', async () => {
    const email = createEmailService({ from: 'a@b.test', transport: null, logger: silent })
    expect(email.configured).toBe(false)
    expect(await email.send({ to: 'x@y.test', subject: 's', html: 'h', text: 't' })).toEqual({
      sent: false,
      reason: 'no configurado',
    })
    expect(smtpTransportFromEnv(loadEnv(testEnv))).toBeNull()
  })

  it('con transporte: envía y captura; un fallo no lanza', async () => {
    const mem = createMemoryTransport()
    const ok = createEmailService({ from: 'a@b.test', transport: mem.transport, logger: silent })
    const r = await ok.send({ to: 'x@y.test', subject: 's', html: 'h', text: 't' })
    expect(r.sent).toBe(true)
    expect(mem.outbox[0]).toMatchObject({ from: 'a@b.test', to: 'x@y.test' })
    const broken = createEmailService({
      from: 'a@b.test',
      transport: {
        sendMail: async () => {
          throw new Error('ECONNREFUSED')
        },
      },
      logger: silent,
    })
    expect(await broken.send({ to: 'x@y.test', subject: 's', html: 'h', text: 't' })).toMatchObject(
      {
        sent: false,
        reason: 'error',
      },
    )
  })

  it('plantillas en español con datos escapados', () => {
    const inv = invitationEmail({
      tenantName: 'Casa <b>Bonita</b>',
      inviterName: 'Ana',
      inviteeName: 'Luis',
      roleLabel: 'agente',
      link: 'http://localhost:5180/reset-password?token=abc&invite=1',
      expiresDays: 7,
    })
    expect(inv.subject).toContain('Invitación')
    expect(inv.html).toContain('Casa &lt;b&gt;Bonita&lt;/b&gt;')
    expect(inv.html).not.toContain('<b>Bonita</b>')
    expect(inv.text).toContain('token=abc&invite=1')
    const reset = resetPasswordEmail({
      name: 'Ana',
      link: 'http://x/r?token=1',
      expiresMinutes: 60,
    })
    expect(reset.text).toContain('60 minutos')
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;')
  })
})

describe('almacenamiento', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'inmo-storage-'))
  })
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('claves seguras', () => {
    expect(isSafeKey('t1/properties/a.jpg')).toBe(true)
    for (const bad of ['../../src/etc/passwd', '/abs', 'a/../b', 'a//b', 'a/./b', '']) {
      expect(isSafeKey(bad)).toBe(false)
    }
  })

  it('firmas (magic bytes)', () => {
    expect(matchesSignature(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true)
    expect(matchesSignature(new Uint8Array([0x3c, 0x68, 0x74]), 'image/jpeg')).toBe(false)
    expect(matchesSignature(new TextEncoder().encode('%PDF-1.7'), 'application/pdf')).toBe(true)
  })

  it('firmas de fotos y videos de teléfonos y cámaras', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    const ftyp = (brand: string) => enc(`\0\0\0\x18ftyp${brand}\0\0\0\0`)
    expect(matchesSignature(ftyp('heic'), 'image/heic')).toBe(true)
    expect(matchesSignature(ftyp('mif1'), 'image/heif')).toBe(true)
    expect(matchesSignature(ftyp('isom'), 'image/heic')).toBe(false)
    expect(matchesSignature(enc('GIF89a....'), 'image/gif')).toBe(true)
    expect(matchesSignature(ftyp('qt  '), 'video/quicktime')).toBe(true)
    expect(matchesSignature(enc('\0\0\0\x08wide\0\0'), 'video/quicktime')).toBe(true)
    expect(matchesSignature(ftyp('3gp5'), 'video/3gpp')).toBe(true)
    const ebml = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01])
    expect(matchesSignature(ebml, 'video/x-matroska')).toBe(true)
    expect(matchesSignature(ebml, 'video/webm')).toBe(true)
    expect(matchesSignature(enc('RIFF\0\0\0\0AVI LIST'), 'video/x-msvideo')).toBe(true)
    expect(matchesSignature(enc('RIFF\0\0\0\0WEBPVP8 '), 'video/x-msvideo')).toBe(false)
    expect(matchesSignature(new Uint8Array([0, 0, 1, 0xba, 0x44]), 'video/mpeg')).toBe(true)
    const wmv = new Uint8Array([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])
    expect(matchesSignature(wmv, 'video/x-ms-wmv')).toBe(true)
    expect(matchesSignature(enc('<html>'), 'video/mp4')).toBe(false)
  })

  it('driver local: put/get/delete y URLs con o sin prefijo del proxy', async () => {
    const s = createLocalStorage({ root, publicUrl: '/media' })
    const obj = await s.put('t1/properties/a.jpg', new Uint8Array([1, 2, 3]), 'image/jpeg')
    expect(obj.url).toBe('/media/t1/properties/a.jpg')
    expect(await readFile(path.join(root, 't1/properties/a.jpg'))).toEqual(Buffer.from([1, 2, 3]))
    expect(s.keyFromUrl('/media/t1/properties/a.jpg')).toBe('t1/properties/a.jpg')
    expect(s.keyFromUrl('/api/media/t1/properties/a.jpg')).toBe('t1/properties/a.jpg')
    expect(s.keyFromUrl('https://app.test/api/media/t1/x.jpg')).toBe('t1/x.jpg')
    expect(s.keyFromUrl('https://youtube.com/watch?v=1')).toBeNull()
    expect(s.keyFromUrl('/media/../secreto')).toBeNull()
    expect((await s.get('t1/properties/a.jpg'))?.size).toBe(3)
    expect(await s.readHead('t1/properties/a.jpg', 2)).toEqual(new Uint8Array([1, 2]))
    expect((await s.stat('t1/properties/a.jpg'))?.size).toBe(3)
    const ranged = await s.get('t1/properties/a.jpg', { start: 1, end: 2 })
    const chunks: Buffer[] = []
    for await (const c of ranged?.stream ?? []) chunks.push(Buffer.from(c as Buffer))
    expect(Buffer.concat(chunks)).toEqual(Buffer.from([2, 3]))
    expect((await s.toLocalFile('t1/properties/a.jpg')).path).toBe(
      path.join(root, 't1/properties/a.jpg'),
    )
    expect(await s.get('../../etc/passwd')).toBeNull()
    await s.delete('t1/properties/a.jpg')
    expect(await s.get('t1/properties/a.jpg')).toBeNull()
    await expect(s.put('../../src/fuera.txt', new Uint8Array([1]), 'text/plain')).rejects.toThrow()
  })

  it('driver local: borra carpetas completas (HLS) sin salir del almacenamiento', async () => {
    const s = createLocalStorage({ root, publicUrl: '/media' })
    await s.put('t1/properties/v1/hls-0a1b2c3d/master.m3u8', new Uint8Array([1]), 'x')
    await s.put('t1/properties/v1/hls-0a1b2c3d/360p/seg_000.m4s', new Uint8Array([1]), 'x')
    await s.put('t1/properties/v1/video.mp4', new Uint8Array([1]), 'video/mp4')
    await s.deletePrefix('t1/properties/v1/hls-0a1b2c3d')
    expect(await s.stat('t1/properties/v1/hls-0a1b2c3d/360p/seg_000.m4s')).toBeNull()
    expect(await s.stat('t1/properties/v1/video.mp4')).not.toBeNull()
    await s.deletePrefix('t1/properties/v1/no-existe')
    await expect(s.deletePrefix('..')).rejects.toThrow()
    await expect(s.deletePrefix('')).rejects.toThrow()
  })

  it('driver local: lista solo las carpetas inmediatas , con tope y sin salir', async () => {
    const s = createLocalStorage({ root, publicUrl: '/media' })
    await s.put('t9/contact-avatars/l1/a-thumb.webp', new Uint8Array([1]), 'image/webp')
    await s.put('t9/contact-avatars/l2/a-thumb.webp', new Uint8Array([1]), 'image/webp')
    await s.put('t9/contact-avatars/suelto.webp', new Uint8Array([1]), 'image/webp')
    expect((await s.listFolders('t9/contact-avatars', 10)).sort()).toEqual(['l1', 'l2'])
    expect(await s.listFolders('t9/contact-avatars', 1)).toHaveLength(1)
    expect(await s.listFolders('t9/no-existe', 10)).toEqual([])
    expect(await s.listFolders('', 100)).toContain('t9')
    await expect(s.listFolders('..', 10)).rejects.toThrow()
  })

  it('tipos MIME del video adaptativo (HLS fMP4)', () => {
    expect(contentTypeOf('a/hls-x/master.m3u8')).toBe('application/vnd.apple.mpegurl')
    expect(contentTypeOf('a/hls-x/360p/seg_001.m4s')).toBe('video/iso.segment')
    expect(contentTypeOf('a/hls-x/360p/init_0.mp4')).toBe('video/mp4')
  })

  it('sin STORAGE_LOCAL_PATH: "no configurado" (503 al subir)', async () => {
    const s = createStorageFromEnv(loadEnv(testEnv), silent)
    expect(s.configured).toBe(false)
    await expect(s.put('a.jpg', new Uint8Array([1]), 'image/jpeg')).rejects.toMatchObject({
      status: 503,
      code: 'INTEGRATION_NOT_CONFIGURED',
    })
  })
})
