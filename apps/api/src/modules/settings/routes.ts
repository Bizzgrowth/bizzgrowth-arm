import {
  generateBotPromptSchema,
  IMAGE_SOURCE_MAX_BYTES,
  LOGO_MAX_BYTES,
  ok,
  tenantUpdateSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { readEditableImageForm } from '../../lib/editable-image'
import { scopeOf } from '../../lib/scope'
import { bodyLimit } from '../../middleware/body-limit'
import { validate } from '../../middleware/validate'
import { aiQuota } from '../billing/guard'
import * as service from './service'

/**
 * `/v1/tenant` — configuración de la inmobiliaria.
 * Lectura: cualquier rol del tenant. Escritura: `settings:manage` (admin; RLS igual).
 */
export function settingsRoutes(deps: Pick<AppDeps, 'env' | 'storage' | 'data'>) {
  const r = new Hono<AppEnv>()

  r.get('/', async (c) => c.json(ok(await service.getTenant(deps, scopeOf(c)))))

  r.patch('/', validate('json', tenantUpdateSchema), async (c) =>
    c.json(ok(await service.updateTenant(deps, scopeOf(c), c.req.valid('json')))),
  )

  r.post('/logo', bodyLimit(LOGO_MAX_BYTES + IMAGE_SOURCE_MAX_BYTES + 512 * 1024), async (c) => {
    const input = readEditableImageForm(await c.req.parseBody(), 'el logo')
    return c.json(ok(await service.uploadLogo(deps, scopeOf(c), input)), 201)
  })

  r.delete('/logo', async (c) => c.json(ok(await service.deleteLogo(deps, scopeOf(c)))))

  r.post(
    '/bot-prompt/generate',
    validate('json', generateBotPromptSchema),
    aiQuota(deps),
    async (c) => c.json(ok(await service.generateBotPrompt(deps, scopeOf(c), c.req.valid('json')))),
  )

  return r
}
