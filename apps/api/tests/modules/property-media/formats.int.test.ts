import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { PropertyMedia, User } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMemoryQueue, type MemoryQueue } from '../../../src/integrations/runtime'
import {
  bmp24,
  exifWithGps,
  gradient,
  jpegWithExif,
  PERSONAL_MARKERS,
  pngChunk,
  pngWithChunks,
  storedPng,
} from '../../support/image-builders'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
} from '../../support/int-app'
import { AVIF_96x64_GPS, fromBase64, HEIC_96x64_GPS } from '../../support/media-fixtures'

/*
 * por la API real: el tipo que se registra es el de la FIRMA (nunca el de la extensión ni el
 * del navegador), los formatos nuevos se aceptan, lo que no es foto se rechaza con un mensaje
 * claro, los nombres de archivo se limpian y las imágenes que se guardan tal cual (avatar) quedan
 * sin metadatos ni anexos.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let queue: MemoryQueue

const b64 = (s: string) => Buffer.from(s).toString('base64')
const tus = { 'Tus-Resumable': '1.0.0' }
const enc = new TextEncoder()
const PNG = storedPng(8, 6, gradient(8, 6))
/** JPEG 1×1 bien formado. */
const JPEG = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z',
    'base64',
  ),
)

/** Sube por tus (una sola parte) y completa; devuelve la respuesta de `complete`. */
async function upload(c: Client, bytes: Uint8Array, name: string, type: string) {
  const created = await c.call('POST', '/v1/properties/media/uploads', {
    headers: {
      ...tus,
      'Upload-Length': String(bytes.length),
      'Upload-Metadata': `filename ${b64(name)},filetype ${b64(type)}`,
    },
  })
  expect(created.status, name).toBe(201)
  const id = (created.headers.get('location') ?? '').split('/').pop() as string
  const patch = await c.call('PATCH', `/v1/properties/media/uploads/${id}`, {
    headers: { ...tus, 'Upload-Offset': '0', 'Content-Type': 'application/offset+octet-stream' },
    raw: bytes,
  })
  expect(patch.status).toBe(204)
  return c.post<PropertyMedia>('/v1/properties/media/complete', { uploadId: id })
}

beforeAll(async () => {
  t = await buildIntApp()
  queue = createMemoryQueue({ autoRun: false })
  t.deps.integrations.queue = queue
  A = await registerTenant(t.app)
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('fotos de propiedades: formatos y firma real ', () => {
  it('HEIC de iPhone sin tipo (Windows), AVIF, TIFF y BMP se aceptan con su MIME real', async () => {
    const cases: [Uint8Array, string, string, string][] = [
      [fromBase64(HEIC_96x64_GPS), 'IMG_2025.HEIC', '', 'image/heic'],
      [fromBase64(AVIF_96x64_GPS), 'foto.avif', 'image/avif', 'image/avif'],
      [
        Uint8Array.from([...enc.encode('II*\0'), 8, 0, 0, 0, ...new Array(56).fill(0)]),
        'plano.TIF',
        '',
        'image/tiff',
      ],
      [bmp24(4, 4, gradient(4, 4)), 'escaneo.bmp', 'image/bmp', 'image/bmp'],
    ]
    for (const [bytes, name, type, mime] of cases) {
      const res = await upload(A.client, bytes, name, type)
      expect(res.status, name).toBe(201)
      expect(res.body.data).toMatchObject({ kind: 'image', status: 'processing', mimeType: mime })
      expect(res.body.data.originalName).toBe(name)
    }
  })

  it('extensión mentirosa: una PNG llamada .jpg se registra como image/png', async () => {
    const res = await upload(A.client, PNG, 'sala.jpg', 'image/jpeg')
    expect(res.status).toBe(201)
    expect(res.body.data.mimeType).toBe('image/png')
  })

  it('HTML/SVG/PDF/ZIP con nombre de foto → 415 claro y el original se borra', async () => {
    const fakes: [string, string][] = [
      ['<!doctype html><html><script>alert(1)</script></html>', 'IMG_0001.HEIC'],
      ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'logo.png'],
      ['%PDF-1.7\n1 0 obj', 'foto.jpg'],
      ['PK\x03\x04 un zip', 'foto.webp'],
    ]
    for (const [content, name] of fakes) {
      const res = await upload(A.client, enc.encode(content.padEnd(80, ' ')), name, '')
      expect(res.status, name).toBe(415)
      expect(res.body.error.message).toMatch(/no es una foto válida/)
    }
    const stray = await t.admin`select count(*)::int as n from public.property_media
      where tenant_id = ${A.tenantId} and original_name in ('IMG_0001.HEIC', 'logo.png')`
    expect(stray[0]?.n).toBe(0)
  })

  it('JPEG XL se reconoce y se rechaza diciendo el formato', async () => {
    const jxl = Uint8Array.from([0xff, 0x0a, ...new Array(80).fill(0)])
    // Por extensión no pasa del primer filtro…
    const created = await A.client.call('POST', '/v1/properties/media/uploads', {
      headers: {
        ...tus,
        'Upload-Length': String(jxl.length),
        'Upload-Metadata': `filename ${b64('foto.jxl')},filetype ${b64('image/jxl')}`,
      },
    })
    expect(created.status).toBe(415)
    expect(created.body.error.message).toMatch(/HEIC.*TIFF.*BMP/)
    // …y si viene con otro nombre, la firma lo delata.
    const res = await upload(A.client, jxl, 'foto.jpg', 'image/jpeg')
    expect(res.status).toBe(415)
    expect(res.body.error.message).toMatch(/JPEG XL no es compatible/)
  })

  it('el nombre del archivo se limpia (rutas, control, caracteres invisibles)', async () => {
    const res = await upload(A.client, PNG, '../../etc/fo‮to\r\n.png', 'image/png')
    expect(res.status).toBe(201)
    expect(res.body.data.originalName).toBe('foto.png')
  })
})

describe('avatar (imagen que se guarda tal cual): sin metadatos ni anexos ', () => {
  it('EXIF con GPS y un ZIP anexado: lo guardado no trae ni lo uno ni lo otro', async () => {
    const dirty = new Uint8Array([
      ...jpegWithExif(JPEG, exifWithGps(1), 'Dato Personal'),
      ...enc.encode('PK\x03\x04secreto.txtPK\x05\x06\0\0\0\0'),
    ])
    const form = new FormData()
    form.set('file', new File([dirty], 'yo.jpg', { type: 'image/jpeg' }))
    const res = await A.client.call<User>('POST', '/v1/users/me/avatar', { form })
    expect(res.status).toBe(200)
    const url = res.body.data.avatarUrl as string
    const key = url.replace(/^\/media\//, '')
    const stored = await readFile(path.join(t.storageRoot, key))
    const text = stored.toString('latin1')
    for (const m of [...PERSONAL_MARKERS, 'Exif', 'PK\x05\x06', 'secreto']) {
      expect(text).not.toContain(m)
    }
    expect(new Uint8Array(stored)).toEqual(JPEG)
  })

  it('PNG con <script> dentro de los píxeles sin comprimir → 415', async () => {
    const payload = [...enc.encode('<script>alert(document.cookie)</script>')]
    const evil = storedPng(payload.length / 3 + 1, 1, (x) => payload.slice(x * 3, x * 3 + 3))
    const form = new FormData()
    form.set('file', new File([evil], 'yo.png', { type: 'image/png' }))
    const res = await A.client.call('POST', '/v1/users/me/avatar', { form })
    expect(res.status).toBe(415)
    expect(res.body.error.message).toMatch(/datos que no son de imagen/)
  })

  it('PNG con texto del autor en metadatos: se guarda sin él', async () => {
    const form = new FormData()
    const png = pngWithChunks(PNG, [pngChunk('tEXt', enc.encode('Author\0Dato Personal'))])
    form.set('file', new File([png], 'yo.png', { type: 'image/png' }))
    const res = await A.client.call<User>('POST', '/v1/users/me/avatar', { form })
    expect(res.status).toBe(200)
    const key = (res.body.data.avatarUrl as string).replace(/^\/media\//, '')
    expect(new Uint8Array(await readFile(path.join(t.storageRoot, key)))).toEqual(PNG)
  })
})
