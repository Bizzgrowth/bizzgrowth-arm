import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { contentTypeOf, isSafeKey } from './files'
import type { StorageService } from './index'

export interface S3Options {
  bucket: string
  region: string
  endpoint?: string
  accessKeyId: string
  secretAccessKey: string
  /** Base pública (CDN o bucket público). Si falta: `<endpoint>/<bucket>`. */
  publicUrl?: string
  forcePathStyle: boolean
}

const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable'

/** Cliente S3 compartido por el driver y las subidas reanudables (`@tus/s3-store`). */
export function s3ClientConfig(opts: S3Options) {
  return {
    region: opts.region,
    endpoint: opts.endpoint,
    forcePathStyle: opts.forcePathStyle,
    credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
  }
}

/**
 * Driver S3 (AWS, Cloudflare R2, Backblaze, MinIO…). Los objetos se sirven desde el bucket
 * (o su CDN, que debe aceptar `Range` para el video), no desde la API: `get()` devuelve null y
 * `GET /media/*` responde 404.
 */
export function createS3Storage(opts: S3Options): StorageService {
  const client = new S3Client(s3ClientConfig(opts))
  const base = (
    opts.publicUrl ??
    (opts.endpoint
      ? `${opts.endpoint.replace(/\/+$/, '')}/${opts.bucket}`
      : `https://${opts.bucket}.s3.${opts.region}.amazonaws.com`)
  ).replace(/\/+$/, '')

  const checked = (key: string) => {
    if (!isSafeKey(key)) throw new Error(`Clave de almacenamiento inválida: ${key}`)
    return key
  }

  const head = async (key: string) => {
    try {
      return await client.send(new HeadObjectCommand({ Bucket: opts.bucket, Key: checked(key) }))
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status === 404) return null
      throw err
    }
  }

  const getBody = async (key: string, range?: string) => {
    const res = await client.send(
      new GetObjectCommand({ Bucket: opts.bucket, Key: checked(key), Range: range }),
    )
    if (!(res.Body instanceof Readable)) throw new Error('Respuesta S3 sin cuerpo legible')
    return res.Body
  }

  return {
    driver: 's3',
    configured: true,
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: opts.bucket,
          Key: checked(key),
          Body: body,
          ContentType: contentType,
          CacheControl: CACHE_IMMUTABLE,
        }),
      )
      return { key, url: `${base}/${key}`, size: body.byteLength, contentType }
    },
    async putFile(key, filePath, contentType, putOpts = {}) {
      const { size } = await stat(filePath)
      // PutObject en streaming acepta hasta 5 GB: las versiones procesadas quedan muy por debajo.
      await client.send(
        new PutObjectCommand({
          Bucket: opts.bucket,
          Key: checked(key),
          Body: createReadStream(filePath),
          ContentLength: size,
          ContentType: contentType,
          CacheControl: CACHE_IMMUTABLE,
        }),
      )
      if (putOpts.move) await rm(filePath, { force: true })
      return { key, url: `${base}/${key}`, size, contentType }
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: opts.bucket, Key: checked(key) }))
    },
    async deletePrefix(prefix) {
      const Prefix = `${checked(prefix)}/`
      let ContinuationToken: string | undefined
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: opts.bucket, Prefix, ContinuationToken }),
        )
        const Objects = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []))
        if (Objects.length > 0) {
          await client.send(
            new DeleteObjectsCommand({ Bucket: opts.bucket, Delete: { Objects, Quiet: true } }),
          )
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (ContinuationToken)
    },
    async listFolders(prefix, limit) {
      const Prefix = prefix === '' ? '' : `${checked(prefix)}/`
      const out: string[] = []
      let ContinuationToken: string | undefined
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: opts.bucket,
            Prefix,
            Delimiter: '/',
            ContinuationToken,
            MaxKeys: Math.min(1000, limit),
          }),
        )
        for (const p of page.CommonPrefixes ?? []) {
          const name = p.Prefix?.slice(Prefix.length).replace(/\/$/, '') ?? ''
          if (name && isSafeKey(name) && !name.includes('/')) out.push(name)
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (ContinuationToken && out.length < limit)
      return out.slice(0, limit)
    },
    urlFor: (key) => `${base}/${key}`,
    keyFromUrl(url) {
      if (!url.startsWith(`${base}/`)) return null
      const key = decodeURIComponent(url.slice(base.length + 1).split('?')[0] ?? '')
      return isSafeKey(key) ? key : null
    },
    async stat(key) {
      const h = await head(key)
      if (!h) return null
      return {
        size: Number(h.ContentLength ?? 0),
        mtime: h.LastModified ?? new Date(0),
        contentType: h.ContentType ?? contentTypeOf(key),
      }
    },
    get: async () => null,
    async readHead(key, bytes) {
      if (!(await head(key))) return null
      const body = await getBody(key, `bytes=0-${Math.max(0, bytes - 1)}`)
      const chunks: Buffer[] = []
      for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array))
      return new Uint8Array(Buffer.concat(chunks).subarray(0, bytes))
    },
    async toLocalFile(key, tmpDir = tmpdir()) {
      await mkdir(tmpDir, { recursive: true })
      const dest = path.join(tmpDir, `s3-${randomUUID()}${path.extname(key)}`)
      await pipeline(await getBody(key), createWriteStream(dest))
      return { path: dest, cleanup: () => rm(dest, { force: true }) }
    },
  }
}
