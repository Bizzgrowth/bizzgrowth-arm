import {
  channelCreateSchema,
  channelTemplatesInputSchema,
  channelUpdateSchema,
  connectSchema,
  idParamSchema,
  ok,
  testMessageSchema,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as channels from './channels'
import { mountNumberRoutes } from './numbers/routes'

/** Esta ruta solo ve canales de WhatsApp (Instagram/Messenger: `/v1/channels`). */
const WA = ['whatsapp'] as const

/**
 * `/v1/whatsapp/channels` — canales de WhatsApp del tenant (contrato
 * packages/contracts/src/whatsapp.ts). Lectura: cualquier rol. Escritura y conexión:
 * `whatsapp:manage` (admin). Credenciales: solo escritura (cifradas, nunca se devuelven).
 * Un id de Instagram/Messenger responde el mismo 404 que uno inexistente.
 */
export function whatsappRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/channels', async (c) => c.json(ok(await channels.listChannels(deps, scopeOf(c), WA))))

  r.post('/channels', validate('json', channelCreateSchema), async (c) =>
    c.json(ok(await channels.createChannel(deps, scopeOf(c), c.req.valid('json'))), 201),
  )

  r.patch('/channels/:id', id, validate('json', channelUpdateSchema), async (c) =>
    c.json(
      ok(
        await channels.updateChannel(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          WA,
        ),
      ),
    ),
  )

  r.delete('/channels/:id', id, async (c) =>
    c.json(ok(await channels.deleteChannel(deps, scopeOf(c), c.req.valid('param').id, WA))),
  )

  r.post('/channels/:id/default', id, async (c) =>
    c.json(
      ok(
        await channels.updateChannel(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          { isDefault: true },
          WA,
        ),
      ),
    ),
  )

  r.post('/channels/:id/connect', id, validate('json', connectSchema), async (c) =>
    c.json(
      ok(
        await channels.connectChannel(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          WA,
        ),
      ),
    ),
  )

  r.get('/channels/:id/status', id, async (c) =>
    c.json(ok(await channels.channelStatus(deps, scopeOf(c), c.req.valid('param').id, WA))),
  )

  r.post('/channels/:id/disconnect', id, async (c) =>
    c.json(ok(await channels.disconnectChannel(deps, scopeOf(c), c.req.valid('param').id, WA))),
  )

  r.get('/channels/:id/templates', id, async (c) =>
    c.json(ok(await channels.channelTemplates(deps, scopeOf(c), c.req.valid('param').id, WA))),
  )

  r.put('/channels/:id/templates', id, validate('json', channelTemplatesInputSchema), async (c) =>
    c.json(
      ok(
        await channels.updateChannelTemplates(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          WA,
        ),
      ),
    ),
  )

  r.post('/channels/:id/test', id, validate('json', testMessageSchema), async (c) =>
    c.json(
      ok(
        await channels.sendTestMessage(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          WA,
        ),
      ),
    ),
  )

  // bandejas (números) y sus vías — conectar, desvincular, borrar, elegir vía, Meta.
  mountNumberRoutes(r, deps)

  return r
}
