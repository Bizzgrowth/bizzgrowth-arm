import pino from 'pino'
import { createApp } from '../../src/app'
import { createDeps } from '../../src/bootstrap'
import type { Constants } from '../../src/config/constants'
import type { AppDeps } from '../../src/context'
import { createMemoryTransport } from '../../src/integrations/email'
import { loadTestEnv } from '../../src/test-env'

/**
 * App completa SIN base de datos real (URLs ficticias: postgres.js no conecta hasta la primera
 * consulta). Sirve para probar middlewares, errores y rutas que no tocan la BD.
 */
export function buildUnitApp(
  opts: {
    ping?: () => Promise<void>
    jobsHealth?: AppDeps['jobsHealth']
    env?: Record<string, string>
    /** Constantes de config/constants.ts que la prueba cambia. */
    constants?: Partial<Constants>
  } = {},
) {
  const env = loadTestEnv(opts.env, opts.constants)
  const mail = createMemoryTransport()
  const { deps, close } = createDeps(env, pino({ level: 'silent' }), {
    emailTransport: mail.transport,
    pool: { app: 1, admin: 1 },
  })
  const app = createApp({
    ...deps,
    ping: opts.ping ?? (async () => {}),
    ...(opts.jobsHealth ? { jobsHealth: opts.jobsHealth } : {}),
  })
  return { app, deps, outbox: mail.outbox, close }
}
