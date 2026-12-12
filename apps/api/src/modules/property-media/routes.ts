import {
  idParamSchema,
  mediaCompleteSchema,
  mediaKindSchema,
  mediaStatusQuerySchema,
  ok,
  PROPERTY_SIMPLE_UPLOAD_MAX_BYTES,
} from '@inmobiliaria/contracts'
import { type Context, Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { assertStorageQuota } from '../billing/guard'
import * as service from './service'
import { createMediaUploads } from './uploads'

/**
 * `/v1/properties/media` — fotos y videos de propiedades (ver contracts/property-media.ts).
 * Se monta dentro de `/v1/properties` ANTES de `/:id`.
 */
export function propertyMediaRoutes(
  deps: Pick<AppDeps, 'env' | 'storage' | 'logger' | 'data' | 'integrations'>,
) {
  const r = new Hono<AppEnv>()
  const uploads = createMediaUploads(deps)

  // Subida reanudable (tus): POST crea, HEAD consulta el avance, PATCH envía partes,
  // DELETE cancela. El cuerpo se transmite en streaming al disco/S3 (sin límite JSON).
  const tus = async (c: Context<AppEnv>) => {
    if (!uploads) throw errors.notConfigured('El almacenamiento de archivos')
    // Las subidas no se descargan (tus permitiría GET del archivo a medio subir).
    if (c.req.method === 'GET') throw errors.notFound('Subida')
    // Cuota de almacenamiento del plan: se valida al CREAR la subida con su tamaño total.
    if (c.req.method === 'POST') {
      const length = Number(c.req.header('upload-length'))
      if (Number.isFinite(length) && length > 0) {
        await assertStorageQuota(deps, scopeOf(c), length)
      }
    }
    uploads.bind(c.req.raw, c.var.auth)
    return uploads.server.handleWeb(c.req.raw)
  }
  r.on(['POST', 'HEAD', 'PATCH', 'DELETE', 'OPTIONS', 'GET'], '/uploads', tus)
  r.on(['POST', 'HEAD', 'PATCH', 'DELETE', 'OPTIONS', 'GET'], '/uploads/:uploadId', tus)

  r.post('/complete', validate('json', mediaCompleteSchema), async (c) => {
    const { media, created } = await service.completeUpload(
      deps,
      uploads,
      scopeOf(c),
      c.req.valid('json').uploadId,
    )
    return c.json(ok(media), created ? 201 : 200)
  })

  // Subida simple multipart (compatibilidad; hasta 100 MB).
  r.post('/', bodyLimit(PROPERTY_SIMPLE_UPLOAD_MAX_BYTES + 1024 * 1024), async (c) => {
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) {
      throw errors.validation('Adjunta un archivo en el campo `file`', [
        { path: ['file'], message: 'Archivo requerido' },
      ])
    }
    const kind = form.kind === undefined ? null : mediaKindSchema.safeParse(form.kind)
    if (kind && !kind.success) throw errors.validation('`kind` debe ser image o video')
    await assertStorageQuota(deps, scopeOf(c), file.size)
    return c.json(
      ok(await service.uploadSimple(deps, scopeOf(c), file, kind ? kind.data : null)),
      201,
    )
  })

  r.get('/', validate('query', mediaStatusQuerySchema), async (c) =>
    c.json(ok(await service.getMediaStatus(deps, scopeOf(c), c.req.valid('query').ids))),
  )

  // vista previa privada de un archivo en revisión o rechazado (no tiene versión pública).
  r.get('/:id/preview', validate('param', idParamSchema), async (c) => {
    const bytes = await service.mediaPreview(deps, scopeOf(c), c.req.valid('param').id)
    return c.body(new Uint8Array(bytes).buffer as ArrayBuffer, 200, {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    })
  })

  r.post('/:id/retry', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.retryMedia(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.delete('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.discardMedia(deps, scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
