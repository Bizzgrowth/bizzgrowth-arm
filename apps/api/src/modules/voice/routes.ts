import { assistantVoiceConfigSchema, ok, type VoiceCatalog } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import type { AppDeps, AppEnv } from '../../context'
import { createElevenLabsClient, ElevenLabsError } from '../../integrations/elevenlabs/client'
import { AppError, errors } from '../../lib/errors'
import { scopeOf } from '../../lib/scope'
import { validate } from '../../middleware/validate'
import { elevenLabsKey, getVoiceState, putVoiceConfig } from './config'

/**
 * `/v1/assistant/voice` (`assistant:configure`, solo admin): ajustes de la voz del Empleado IA y
 * catálogo de voces de la cuenta de ElevenLabs del cliente (saldo + voces). La clave nunca sale.
 */
type Deps = Pick<AppDeps, 'data' | 'env' | 'cipher' | 'integrations' | 'rateLimiter'>

export async function voiceCatalog(deps: Deps, tenantId: string): Promise<VoiceCatalog> {
  const key = await elevenLabsKey(deps, tenantId)
  if (!key) throw errors.notConfigured('ElevenLabs (conéctalo en Conectores › Integraciones)')
  try {
    const client = createElevenLabsClient(key, deps.integrations.fetch, {
      sleep: deps.integrations.sleep,
    })
    const [plan, voices] = await Promise.all([client.subscription(), client.voices()])
    return { plan, voices }
  } catch (err) {
    if (err instanceof ElevenLabsError) throw new AppError(502, 'UPSTREAM_ERROR', err.message)
    throw err
  }
}

export function voiceRoutes(deps: Deps) {
  const r = new Hono<AppEnv>()
  r.get('/', async (c) => c.json(ok(await getVoiceState(deps, scopeOf(c)))))
  r.put('/', validate('json', assistantVoiceConfigSchema), async (c) =>
    c.json(ok(await putVoiceConfig(deps, scopeOf(c), c.req.valid('json')))),
  )
  r.get(
    '/catalog',
    deps.rateLimiter.middleware('assistant-voice-catalog', 20, (c) => c.var.auth.userId, 60),
    async (c) => c.json(ok(await voiceCatalog(deps, scopeOf(c).auth.tenant.id))),
  )
  return r
}
