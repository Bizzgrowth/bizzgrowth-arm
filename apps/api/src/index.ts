import { Server as HttpServer } from 'node:http'
import { serve } from '@hono/node-server'
import { createApp } from './app'
import { createDeps } from './bootstrap'
import { EnvError, integrationStatus, loadEnv, retiredEnvKeys } from './config/env'
import { SecretFileError } from './config/secret-files'
import { startJobs } from './jobs'
import { createLogger } from './lib/logger'

/** Más que el tiempo que Caddy conserva una conexión ociosa hacia la API (`keepalive`, 2 min). */
const KEEP_ALIVE_TIMEOUT_MS = 125_000

let env: ReturnType<typeof loadEnv>
try {
  env = loadEnv()
} catch (err) {
  // Fail-fast: faltan variables obligatorias del núcleo.
  console.error(err instanceof EnvError || err instanceof SecretFileError ? err.message : err)
  process.exit(1)
}

const logger = createLogger(env)
const { deps, close } = createDeps(env, logger)
const app = createApp(deps)

const status = integrationStatus(env)
const missing = Object.entries(status)
  .filter(([, on]) => !on)
  .map(([k]) => k)
if (missing.length) logger.info({ noConfiguradas: missing }, 'integraciones no configuradas')
// Variables de un `.env` viejo que ya no se leen (ahora son constantes o se quitaron).
const retired = retiredEnvKeys()
if (retired.length) {
  logger.warn({ variables: retired }, 'variables de entorno que ya no se usan: quitarlas del .env')
}

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
    hostname: '0.0.0.0',
    // Subidas reanudables por redes lentas: cada parte puede tardar más de los 5 min por defecto.
    serverOptions: { requestTimeout: env.HTTP_REQUEST_TIMEOUT_MS },
  },
  (info) => {
    logger.info(`API escuchando en el puerto ${info.port}`)
  },
)
// Caddy reutiliza sus conexiones ociosas hacia la API
// hasta 2 min y Node las cerraba a los 5 s (`keepAliveTimeout` por defecto). Si Caddy enviaba una
// petición justo cuando Node cerraba, la conexión se reiniciaba y el visitante recibía un 502
// (los POST, p. ej. los webhooks de WhatsApp, no se reintentan). Node debe esperar MÁS que el proxy.
if (server instanceof HttpServer) {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS
  server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 1_000
}

// Workers, cron y outbox (pg-boss). Si falla, la API sigue sirviendo y se registra el error.
const jobs = startJobs(deps).catch((err) => {
  logger.error({ err }, 'no se pudieron iniciar los jobs')
  // /health responde 503: sin cola no hay bot, outbox ni multimedia.
  deps.jobsHealth = () => 'error'
  return { stop: async () => {} }
})

const shutdown = (signal: string) => {
  logger.info(`${signal} recibido, cerrando`)
  server.close(() => {
    jobs
      .then((j) => j.stop())
      .catch(() => {})
      .finally(() => close().finally(() => process.exit(0)))
  })
  // Conexiones SSE abiertas impiden el cierre limpio: se fuerza a los 10 s.
  setTimeout(() => process.exit(1), 10_000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
