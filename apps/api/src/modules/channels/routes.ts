import {
  channelUpdateSchema,
  idParamSchema,
  messagingChannelCreateSchema,
  messagingConnectSchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import * as channels from '../whatsapp/channels'

/**
 * `/v1/channels` — todos los canales de mensajería del tenant (WhatsApp, Instagram, Messenger;
 * contrato packages/contracts/src/channels.ts). Lectura `whatsapp:read`; escritura, conexión y
 * "Probar" `whatsapp:manage` (admin). Credenciales: solo escritura (cifradas, nunca vuelven).
 * La lógica es la de `modules/whatsapp/channels.ts` (un solo servicio para todos los canales).
 */
export function channelRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const id = validate('param', idParamSchema)

  r.get('/', async (c) => c.json(ok(await channels.listChannels(deps, scopeOf(c)))))

  r.post('/', validate('json', messagingChannelCreateSchema), async (c) =>
    c.json(ok(await channels.createChannel(deps, scopeOf(c), c.req.valid('json'))), 201),
  )

  r.patch('/:id', id, validate('json', channelUpdateSchema), async (c) =>
    c.json(
      ok(
        await channels.updateChannel(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )

  r.delete('/:id', id, async (c) =>
    c.json(ok(await channels.deleteChannel(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/connect', id, validate('json', messagingConnectSchema), async (c) =>
    c.json(
      ok(
        await channels.connectChannel(
          deps,
          scopeOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
    ),
  )

  r.get('/:id/status', id, async (c) =>
    c.json(ok(await channels.channelStatus(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/verify', id, async (c) =>
    c.json(ok(await channels.verifyChannel(deps, scopeOf(c), c.req.valid('param').id))),
  )

  r.post('/:id/disconnect', id, async (c) =>
    c.json(ok(await channels.disconnectChannel(deps, scopeOf(c), c.req.valid('param').id))),
  )

  return r
}
