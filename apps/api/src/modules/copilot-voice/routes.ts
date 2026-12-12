import {
  copilotVoiceInputSchema,
  copilotVoicePinInputSchema,
  idParamSchema,
  ok,
} from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { clearVoicePin, setVoicePin } from './pins'
import { getVoiceState, putVoiceSettings, rotateToolSecret, testVoice } from './settings'

/**
 * `/v1/tenant/copilot/voice*`: llamadas de WhatsApp al copiloto. Solo el admin
 * (`settings:manage`, route-policies-copilot.ts); RLS de la sesión. El secreto de las herramientas
 * y el PIN viajan UNA vez en la respuesta (`Cache-Control: no-store`).
 */
export function copilotVoiceRoutes(deps: AppDeps) {
  const r = new Hono<AppEnv>()
  const now = () => deps.integrations.clock.now()
  r.get('/', async (c) => c.json(ok(await getVoiceState(deps, scopeOf(c), now()))))
  r.put('/', validate('json', copilotVoiceInputSchema), async (c) =>
    c.json(ok(await putVoiceSettings(deps, scopeOf(c), c.req.valid('json'), now()))),
  )
  r.post('/test', async (c) => c.json(ok(await testVoice(deps, scopeOf(c), now()))))
  r.post('/tool-secret', async (c) => {
    const out = await rotateToolSecret(deps, scopeOf(c))
    c.header('Cache-Control', 'no-store')
    return c.json(ok(out), 201)
  })
  r.put(
    '/members/:id/pin',
    validate('param', idParamSchema),
    validate('json', copilotVoicePinInputSchema),
    async (c) => {
      const out = await setVoicePin(
        scopeOf(c),
        deps.env.BETTER_AUTH_SECRET,
        c.req.valid('param').id,
        c.req.valid('json'),
      )
      c.header('Cache-Control', 'no-store')
      return c.json(ok(out))
    },
  )
  r.delete('/members/:id/pin', validate('param', idParamSchema), async (c) => {
    await clearVoicePin(scopeOf(c), c.req.valid('param').id)
    return c.json(ok(await getVoiceState(deps, scopeOf(c), now())))
  })
  return r
}
