import {
  idParamSchema,
  ok,
  propertyCreateSchema,
  propertyListQuerySchema,
  propertyUpdateSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { planGuard } from '../billing/guard'
import { propertyMediaRoutes } from '../property-media/routes'
import { assistantMediaLimit } from './assistant-media'
import * as service from './service'

/**
 * `/v1/properties` — MÓDULO DE REFERENCIA (ver docs/arquitectura/API.md).
 * La ruta solo: valida (contratos Zod), autoriza (permiso/rol), arma el `scope` y responde
 * con el sobre uniforme. La lógica vive en `service.ts`; el SQL en `repo.ts`.
 * Lectura: cualquier rol del tenant. Escritura: `properties:write` (admin, agent).
 * Borrado: solo admin (igual que RLS).
 */
export function propertiesRoutes(
  deps: Pick<AppDeps, 'env' | 'storage' | 'logger' | 'data' | 'integrations'>,
) {
  const r = new Hono<AppEnv>()

  r.get('/', validate('query', propertyListQuerySchema), async (c) =>
    c.json(ok(await service.listProperties(deps, scopeOf(c), c.req.valid('query')))),
  )

  // Fotos y videos: subida reanudable, estado del procesamiento… (antes de `/:id`).
  r.route('/media', propertyMediaRoutes(deps))

  // cuántas fotos/videos se pueden elegir para el asistente (antes de `/:id`).
  r.get('/assistant-media-limit', async (c) =>
    c.json(ok(await assistantMediaLimit(deps.data, scopeOf(c).auth.tenant.id))),
  )

  r.get('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getProperty(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.get('/:id/stats', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.getPropertyStats(scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/', validate('json', propertyCreateSchema), planGuard(deps, 'properties'), async (c) =>
    c.json(ok(await service.createProperty(deps, scopeOf(c), c.req.valid('json'))), 201),
  )

  r.patch(
    '/:id',
    validate('param', idParamSchema),
    validate('json', propertyUpdateSchema),
    async (c) =>
      c.json(
        ok(
          await service.updateProperty(
            deps,
            scopeOf(c),
            c.req.valid('param').id,
            c.req.valid('json'),
          ),
        ),
      ),
  )

  r.delete('/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.deleteProperty(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post(
    '/:id/duplicate',
    validate('param', idParamSchema),
    planGuard(deps, 'properties'),
    async (c) =>
      c.json(ok(await service.duplicateProperty(deps, scopeOf(c), c.req.valid('param').id)), 201),
  )

  r.post('/:id/views', validate('param', idParamSchema), async (c) =>
    c.json(ok(await service.registerView(scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
