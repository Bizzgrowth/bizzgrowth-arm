import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '../../src/config/env'
import { createStorageFromEnv } from '../../src/integrations/storage'
import { testEnv } from '../../src/test-env'
import { type HttpMock, startHttpMock } from '../support/http-mock'

/*
 * Driver S3 contra un servidor S3 simulado (HTTP local, estilo de ruta como MinIO/R2):
 * firma SigV4, PUT/DELETE de objetos, URLs públicas y "no configurado" sin credenciales.
 * Solo faltan las credenciales reales del bucket.
 */

let s3: HttpMock
const KEY = '0b6f7c1e-2b3c-4d5e-8f90-123456789abc/propiedades/foto.webp'

beforeAll(async () => {
  s3 = await startHttpMock({
    [`PUT /inmo-bucket/${KEY}`]: () => ({ status: 200, text: '' }),
    [`DELETE /inmo-bucket/${KEY}`]: () => ({ status: 204, text: '' }),
  })
})
afterAll(() => s3.close())

const log = pino({ level: 'silent' })
const s3Env = (extra: Record<string, string> = {}) =>
  loadEnv({
    ...testEnv,
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: s3.url,
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'inmo-bucket',
    S3_ACCESS_KEY_ID: 'AKIAPRUEBA',
    S3_SECRET_ACCESS_KEY: 'secreto-de-prueba',
    ...extra,
  })

describe('almacenamiento S3', () => {
  it('sube con firma SigV4, tipo y caché inmutable; URL pública por endpoint/bucket', async () => {
    const storage = createStorageFromEnv(s3Env(), log)
    expect(storage).toMatchObject({ driver: 's3', configured: true })
    const body = new TextEncoder().encode('RIFF....WEBP')
    const out = await storage.put(KEY, body, 'image/webp')
    expect(out).toMatchObject({ key: KEY, size: body.byteLength, contentType: 'image/webp' })
    expect(out.url).toBe(`${s3.url}/inmo-bucket/${KEY}`)
    const put = s3.calls.find((c) => c.method === 'PUT')
    expect(put?.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAPRUEBA\/\d{8}\/us-east-1\/s3\/aws4_request/,
    )
    expect(put?.headers['content-type']).toBe('image/webp')
    expect(put?.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(storage.keyFromUrl(out.url)).toBe(KEY)
    expect(storage.keyFromUrl('https://otro.cdn/x.webp')).toBeNull()
    await storage.delete(KEY)
    expect(s3.calls.some((c) => c.method === 'DELETE')).toBe(true)
  })

  it('S3_PUBLIC_URL (CDN) define las URLs; claves inseguras se rechazan', async () => {
    const storage = createStorageFromEnv(s3Env({ S3_PUBLIC_URL: 'https://cdn.inmo.test' }), log)
    expect(storage.urlFor(KEY)).toBe(`https://cdn.inmo.test/${KEY}`)
    await expect(
      storage.put('../../src/fuera.txt', new Uint8Array([1]), 'text/plain'),
    ).rejects.toThrow(/inválida/)
  })

  it('lista carpetas inmediatas con Delimiter y paginación ', async () => {
    const pages = [
      { prefixes: ['t9/contact-avatars/l1/', 't9/contact-avatars/l2/'], next: 'tok-2' },
      { prefixes: ['t9/contact-avatars/l3/'], next: null },
    ]
    const listing: Parameters<typeof s3.on>[1] = (call) => {
      const page = call.query.get('continuation-token') === 'tok-2' ? pages[1] : pages[0]
      const common = (page?.prefixes ?? [])
        .map((p) => `<CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes>`)
        .join('')
      const next = page?.next ? `<NextContinuationToken>${page.next}</NextContinuationToken>` : ''
      const truncated = page?.next ? 'true' : 'false'
      return {
        contentType: 'application/xml',
        text: `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>inmo-bucket</Name><Delimiter>/</Delimiter><IsTruncated>${truncated}</IsTruncated>${next}${common}</ListBucketResult>`,
      }
    }
    s3.on('GET /inmo-bucket', listing)
    s3.on('GET /inmo-bucket/', listing)
    const storage = createStorageFromEnv(s3Env(), log)
    expect(await storage.listFolders('t9/contact-avatars', 10)).toEqual(['l1', 'l2', 'l3'])
    const list = s3.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/inmo-bucket'))
    expect(list[0]?.query.get('prefix')).toBe('t9/contact-avatars/')
    expect(list[0]?.query.get('delimiter')).toBe('/')
    expect(await storage.listFolders('t9/contact-avatars', 2)).toEqual(['l1', 'l2'])
    await expect(storage.listFolders('../x', 10)).rejects.toThrow(/inválida/)
  })

  it('sin credenciales: "no configurado" (503 al subir), sin romper el arranque', async () => {
    const storage = createStorageFromEnv(
      loadEnv({ ...testEnv, STORAGE_DRIVER: 's3', S3_BUCKET: 'inmo-bucket' }),
      log,
    )
    expect(storage.configured).toBe(false)
    await expect(storage.put(KEY, new Uint8Array([1]), 'image/webp')).rejects.toMatchObject({
      status: 503,
      code: 'INTEGRATION_NOT_CONFIGURED',
    })
  })
})
