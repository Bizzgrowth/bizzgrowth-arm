import {
  ESCALATION_ATTACHMENT_MAX_BYTES,
  escalationAssignSchema,
  escalationCloseSchema,
  escalationCreateSchema,
  escalationListQuerySchema,
  escalationNoteSchema,
  escalationResolveSchema,
  escalationUpdateSchema,
  idParamSchema,
  ok,
  uuidSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppDeps, AppEnv } from '../../context'
import { errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { assertStorageQuota } from '../billing/guard'
import { hideLeadPhotos } from '../inbox/hide-lead-photos'
import * as service from './service'

const attachmentParamSchema = z.object({ id: uuidSchema, attachmentId: uuidSchema })

/**
 * `/v1/escalations` — lectura: cualquier rol del tenant; escritura: `escalations:manage`
 * (admin, agent). Reasignar una escalación en gestión: solo admin. Resolver: el asignado o admin.
 */
export function escalationsRoutes(deps: Pick<AppDeps, 'storage' | 'env' | 'data'>) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)
  // Solo lectura y API keys no ven la foto del cliente: la misma regla que Leads y Citas.
  r.use(hideLeadPhotos())

  r.get('/', validate('query', escalationListQuerySchema), async (c) =>
    c.json(ok(await service.listEscalations(scopeOf(c), c.req.valid('query')))),
  )

  r.post('/', validate('json', escalationCreateSchema), async (c) => {
    const result = await service.createEscalation(scopeOf(c), c.req.valid('json'))
    return c.json(ok(result), result.deduplicated ? 200 : 201)
  })

  r.get('/:id', id, async (c) =>
    c.json(ok(await service.getEscalation(scopeOf(c), c.req.valid('param').id))),
  )

  r.patch('/:id', id, validate('json', escalationUpdateSchema), async (c) =>
    c.json(
      ok(await service.updateEscalation(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/assign', id, validate('json', escalationAssignSchema), async (c) =>
    c.json(
      ok(await service.assignEscalation(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/resolve', id, validate('json', escalationResolveSchema), async (c) =>
    c.json(
      ok(await service.resolveEscalation(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/close', id, validate('json', escalationCloseSchema), async (c) =>
    c.json(
      ok(await service.closeEscalation(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/reopen', id, validate('json', escalationNoteSchema), async (c) =>
    c.json(
      ok(await service.reopenEscalation(scopeOf(c), c.req.valid('param').id, c.req.valid('json'))),
    ),
  )

  r.post('/:id/notes', id, validate('json', escalationNoteSchema), async (c) =>
    c.json(ok(await service.addNote(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )

  r.get('/:id/attachments', id, async (c) =>
    c.json(ok(await service.listAttachments(scopeOf(c), c.req.valid('param').id))),
  )

  r.post(
    '/:id/attachments',
    id,
    bodyLimit(ESCALATION_ATTACHMENT_MAX_BYTES + 1024 * 1024),
    async (c) => {
      const form = await c.req.parseBody()
      const file = form.file
      if (!(file instanceof File)) {
        throw errors.validation('Adjunta un archivo en el campo `file`', [
          { path: ['file'], message: 'Archivo requerido' },
        ])
      }
      await assertStorageQuota(deps, scopeOf(c), file.size)
      return c.json(
        ok(await service.uploadAttachment(deps, scopeOf(c), c.req.valid('param').id, file)),
        201,
      )
    },
  )

  r.delete(
    '/:id/attachments/:attachmentId',
    validate('param', attachmentParamSchema),
    async (c) => {
      const p = c.req.valid('param')
      return c.json(ok(await service.deleteAttachment(deps, scopeOf(c), p.id, p.attachmentId)))
    },
  )

  return r
}
