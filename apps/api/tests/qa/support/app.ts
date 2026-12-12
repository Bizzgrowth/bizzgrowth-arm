import { cp, mkdtemp } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { serve } from '@hono/node-server'
import pino from 'pino'
import { createApp } from '../../../src/app'
import { createDeps } from '../../../src/bootstrap'
import { createSqlClient } from '../../../src/db/client'
import { SEED_MEDIA_DIR } from '../../../src/db/seed/images'
import { createAiClient } from '../../../src/integrations/ai/client'
import { createMemoryTransport } from '../../../src/integrations/email'
import { JOB_NAMES, type JobName } from '../../../src/integrations/runtime'
import { createLocalStorage } from '../../../src/integrations/storage/local'
import { fakeProvider } from '../../../src/integrations/testing'
import type { InboundMessage } from '../../../src/integrations/whatsapp'
import { jobHandlers } from '../../../src/jobs'
import { serializeInbound } from '../../../src/modules/messaging/pipeline'
import { loadTestEnv } from '../../../src/test-env'
import { urls as urlsDelTrabajador } from '../../support/db/helpers'
import { QA } from './config'
import { realTimeQueue, recordingAi, stampSends } from './runtime'

/*
 * App COMPLETA de la API para la campaña: base de prueba, pipeline real de WhatsApp
 * (webhook → cola → ventana → turno → filtros → envío), copiloto real, IA REAL (servicio local
 * `apps/ai` con el modelo de `QA.model`) y la pasarela del asistente servida por HTTP en
 * `QA.apiPort` para que la IA consulte y agende de verdad. Solo es falso el proveedor de WhatsApp
 * (registra lo que se enviaría) y el correo. Reloj REAL: los tiempos entre mensajes son reales.
 */

export async function buildQaApp() {
  const urls = urlsDelTrabajador()
  const storageRoot = await mkdtemp(path.join(tmpdir(), 'inmo-qa-'))
  // Las fotos de ejemplo (libres de derechos, src/db/seed/assets) se sirven como /media/seed/…
  await cp(
    path.resolve(import.meta.dirname, '../../../src/db/seed/assets'),
    path.join(storageRoot, SEED_MEDIA_DIR),
    { recursive: true },
  )
  const provider = fakeProvider('evolution')
  const { at: sentAt, ids: sentIds } = stampSends(provider)
  const { queue, busy, errors: jobErrors } = realTimeQueue({ [JOB_NAMES.reply]: 6 })
  const mail = createMemoryTransport()
  const config = loadTestEnv(
    {
      DATABASE_URL: urls.app,
      DATABASE_ADMIN_URL: urls.admin,
      RATE_LIMIT_ENABLED: 'false',
      API_SERVICE_KEY: QA.serviceKey,
      AI_SERVICE_URL: `http://127.0.0.1:${QA.aiPort}`,
      AI_INTERNAL_TOKEN: QA.aiToken,
    },
    // Como en producción: el aviso de privacidad sale antes de la primera respuesta.
    { BOT_PRIVACY_NOTICE: true },
  )
  const realAi = createAiClient({
    baseUrl: config.AI_SERVICE_URL,
    token: config.AI_INTERNAL_TOKEN,
    fetch: (input, init) => fetch(input, init),
    agentTimeoutMs: config.AI_AGENT_TIMEOUT_MS,
  })
  const rec = recordingAi(realAi)
  const { deps, close } = createDeps(config, pino({ level: 'silent' }), {
    emailTransport: mail.transport,
    storage: createLocalStorage({ root: storageRoot, publicUrl: '/media' }),
    // Los tamaños de producción (DB_POOL_*_MAX = 15).
    pool: { app: 15, admin: 15 },
    integrations: { providers: () => provider.provider, ai: rec.ai, queue },
  })
  for (const [name, h] of Object.entries(jobHandlers(deps))) queue.register(name as JobName, h)
  const app = createApp(deps)
  const server = serve({ fetch: app.fetch, port: QA.apiPort, hostname: '127.0.0.1' }) as Server
  const admin = createSqlClient(urls.admin, { max: 3 })
  const su = createSqlClient(urls.superuser, { max: 1 })

  /** Un mensaje entra como lo haría el webhook: a la cola `inbound`. */
  const receive = (m: InboundMessage) =>
    deps.integrations.queue.send(JOB_NAMES.inbound, { ...serializeInbound(m) })

  return {
    app,
    deps,
    provider,
    sentAt,
    sentIds,
    busy,
    jobErrors,
    aiCalls: rec.calls,
    admin,
    su,
    receive,
    async close() {
      await new Promise<void>((r) => server.close(() => r()))
      await close()
      await Promise.all([admin.end({ timeout: 5 }), su.end({ timeout: 5 })])
    },
  }
}

export type QaApp = Awaited<ReturnType<typeof buildQaApp>>
