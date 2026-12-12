import {
  copilotConfirmConfigSchema,
  copilotHistoryQuerySchema,
  copilotImagesConfigSchema,
  copilotMemberInputSchema,
  copilotMemberUpdateSchema,
  copilotPhotoVersionsQuerySchema,
  copilotSwitchInputSchema,
  copilotWebConfigSchema,
  idParamSchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { getConfirmState, putConfirmConfig } from './confirm-emojis'
import { copilotTeamMatch, listCopilotChats } from './history'
import { copilotChatThread } from './history-thread'
import { getImagesState, photoVersions, putImagesConfig } from './images-config'
import { createMember, deleteMember, getCopilotConfig, updateMember } from './members'
import { createPairingCode } from './pairing'
import { disconnectMember, getCopilotSwitch, setCopilotSwitch } from './switch'
import { getWebState, putWebConfig } from './web-config'

/**
 * `/v1/tenant/copilot*`: personas autorizadas del copiloto del equipo y su código de
 * vinculación. Solo el admin (`settings:manage`, `route-policies-copilot.ts`); RLS de la sesión.
 */
export function copilotRoutes(deps: Pick<AppDeps, 'integrations' | 'env' | 'storage'>) {
  const r = new Hono<AppEnv>()
  r.get('/', async (c) =>
    c.json(ok(await getCopilotConfig(scopeOf(c), deps.integrations.clock.now()))),
  )
  r.post('/members', validate('json', copilotMemberInputSchema), async (c) =>
    c.json(ok(await createMember(scopeOf(c), c.req.valid('json'))), 201),
  )
  r.patch(
    '/members/:id',
    validate('param', idParamSchema),
    validate('json', copilotMemberUpdateSchema),
    async (c) =>
      c.json(ok(await updateMember(scopeOf(c), c.req.valid('param').id, c.req.valid('json')))),
  )
  r.delete('/members/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await deleteMember(scopeOf(c), c.req.valid('param').id))),
  )
  // código de un solo uso para conectar el WhatsApp de la persona (pairing.ts).
  r.post('/members/:id/pairing-code', validate('param', idParamSchema), async (c) => {
    const opts = { secret: deps.env.BETTER_AUTH_SECRET, now: deps.integrations.clock.now() }
    const code = await createPairingCode(scopeOf(c), opts, c.req.valid('param').id)
    // El código solo viaja en esta respuesta: que ningún intermediario lo guarde.
    c.header('Cache-Control', 'no-store')
    return c.json(ok(code), 201)
  })
  // interruptor general (efecto inmediato) y «Desconectar WhatsApp» (switch.ts).
  r.get('/settings', async (c) => c.json(ok(await getCopilotSwitch(scopeOf(c)))))
  r.put('/settings', validate('json', copilotSwitchInputSchema), async (c) => {
    const now = deps.integrations.clock.now()
    return c.json(ok(await setCopilotSwitch(scopeOf(c), c.req.valid('json').enabled, now)))
  })
  r.post('/members/:id/disconnect', validate('param', idParamSchema), async (c) => {
    const now = deps.integrations.clock.now()
    return c.json(ok(await disconnectMember(scopeOf(c), c.req.valid('param').id, now)))
  })
  // emojis que confirman / cancelan y por qué vía (confirm-emojis.ts; auditado).
  r.get('/confirm', async (c) => c.json(ok(await getConfirmState(scopeOf(c)))))
  r.put('/confirm', validate('json', copilotConfirmConfigSchema), async (c) =>
    c.json(ok(await putConfirmConfig(scopeOf(c), c.req.valid('json')))),
  )
  // «Imágenes con IA» (interruptor, topes, retención; auditado) y versiones de una foto.
  r.get('/images', async (c) =>
    c.json(ok(await getImagesState(scopeOf(c), deps.integrations.clock.now()))),
  )
  r.put('/images', validate('json', copilotImagesConfigSchema), async (c) =>
    c.json(
      ok(await putImagesConfig(scopeOf(c), c.req.valid('json'), deps.integrations.clock.now())),
    ),
  )
  // «Búsqueda en internet» (interruptor y tope diario; auditado) y si hay buscador.
  const webOpts = () => ({
    now: deps.integrations.clock.now(),
    service: Boolean(deps.env.SEARXNG_URL),
  })
  r.get('/web', async (c) => c.json(ok(await getWebState(scopeOf(c), webOpts()))))
  r.put('/web', validate('json', copilotWebConfigSchema), async (c) =>
    c.json(ok(await putWebConfig(scopeOf(c), c.req.valid('json'), webOpts()))),
  )
  r.get('/photo-versions', validate('query', copilotPhotoVersionsQuerySchema), async (c) =>
    c.json(
      ok(await photoVersions(scopeOf(c), c.req.valid('query'), (key) => deps.storage.urlFor(key))),
    ),
  )
  // historial de solo lectura en la Bandeja › Copiloto (history.ts).
  r.get('/history', async (c) =>
    c.json(ok(await listCopilotChats(scopeOf(c), deps.integrations.clock.now()))),
  )
  r.get('/history/thread', validate('query', copilotHistoryQuerySchema), async (c) => {
    const now = deps.integrations.clock.now()
    // miniaturas de las fotos de propiedades con la URL pública del almacenamiento.
    const urlFor = (key: string) => deps.storage.urlFor(key)
    return c.json(
      ok(await copilotChatThread(scopeOf(c), c.req.valid('query'), now, urlFor, deps.storage)),
    )
  })
  r.get('/history/lead/:id', validate('param', idParamSchema), async (c) =>
    c.json(ok(await copilotTeamMatch(scopeOf(c), c.req.valid('param').id))),
  )
  return r
}
