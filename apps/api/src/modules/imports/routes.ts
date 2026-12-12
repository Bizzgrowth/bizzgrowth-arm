import {
  type DataImport,
  IMPORT_MAX_BYTES,
  idParamSchema,
  importConfirmInputSchema,
  importEntitySchema,
  importListQuerySchema,
  importPreviewInputSchema,
  importTemplateQuerySchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import * as repo from './repo'
import {
  assertCanImport,
  cancelImport,
  confirmImport,
  getImport,
  listImports,
  previewImport,
  uploadImport,
} from './service'
import { toCsv } from './table/csv'
import { buildTemplate, templateFileName } from './templates'

/*
 * `/v1/imports` — importación masiva de propiedades, propietarios y leads. Permiso
 * `imports:manage` (route-policies.ts) + `<entidad>:write` en el servicio. Contrato: imports.ts.
 * Las descargas (plantillas y rechazados) salen con `Cache-Control: no-store`.
 */

/** Subidas por usuario y hora (cada una se lee entera para validarla). */
const UPLOADS_PER_HOUR = 30

const download = (body: Uint8Array | string, type: string, name: string) =>
  new Response(typeof body === 'string' ? body : new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })

export function importsRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()

  r.get('/', validate('query', importListQuerySchema), async (c) =>
    c.json(ok(await listImports(scopeOf(c), c.req.valid('query')))),
  )

  r.post(
    '/',
    bodyLimit(IMPORT_MAX_BYTES + 512 * 1024),
    deps.rateLimiter.middleware('imports-upload', UPLOADS_PER_HOUR, (c) => c.var.auth.userId, 3600),
    async (c) => {
      const form = await c.req.parseBody()
      const entity = importEntitySchema.safeParse(form.entity)
      if (!entity.success) {
        throw errors.validation('Elige qué quieres importar', [
          { path: ['entity'], message: 'Propiedades, propietarios o leads' },
        ])
      }
      const file = form.file
      if (!(file instanceof File)) {
        throw errors.validation('Adjunta un archivo en el campo `file`', [
          { path: ['file'], message: 'Archivo requerido' },
        ])
      }
      const scope = scopeOf(c)
      // Permiso de la entidad ANTES de leer el archivo.
      assertCanImport(scope, entity.data)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const created = await uploadImport(scope, entity.data, { name: file.name, bytes })
      return c.json(ok<DataImport>(created), 201)
    },
  )

  r.get(
    '/templates/:entity',
    validate('param', z.object({ entity: importEntitySchema })),
    validate('query', importTemplateQuerySchema),
    async (c) => {
      const { entity } = c.req.valid('param')
      const { format } = c.req.valid('query')
      assertCanImport(scopeOf(c), entity)
      const file = await buildTemplate(entity, format)
      const type =
        format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      return download(file, type, templateFileName(entity, format))
    },
  )

  r.get('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await getImport(scopeOf(c), c.req.valid('param').id))),
  )

  r.post(
    '/:id/preview',
    validate('param', idParamSchema),
    validate('json', importPreviewInputSchema),
    async (c) =>
      c.json(
        ok(await previewImport(deps, scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
      ),
  )

  r.post(
    '/:id/confirm',
    validate('param', idParamSchema),
    validate('json', importConfirmInputSchema),
    async (c) =>
      c.json(
        ok(await confirmImport(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
        202,
      ),
  )

  r.post('/:id/cancel', validate('param', idParamSchema), async (c) =>
    c.json(ok(await cancelImport(scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/rejections', validate('param', idParamSchema), async (c) => {
    const id = c.req.valid('param').id
    const { imp, rows } = await scopeOf(c).db.read(async (tx) => {
      const imp = await repo.findById(tx, id)
      return { imp, rows: imp ? await repo.rejectionsOf(tx, id) : [] }
    })
    if (!imp) throw errors.notFound('Importación')
    const csv = toCsv([
      ['Fila', 'Motivo', ...imp.headers],
      ...rows.map((r) => [String(r.row), r.reason, ...r.cells]),
    ])
    return download(
      csv,
      'text/csv; charset=utf-8',
      `rechazadas-${imp.entity}-${id.slice(0, 8)}.csv`,
    )
  })

  return r
}
