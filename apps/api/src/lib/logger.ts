import pino from 'pino'
import type { Env } from '../config/env'

export type Logger = pino.Logger

/**
 * Campos que nunca se escriben en el log. `request-log.ts` ya no
 * registra cuerpos ni cabeceras; esto cubre lo que un módulo pase a mano (`log.info({ … })`) y
 * los errores de clientes HTTP que llevan su configuración (`err.config.headers`).
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-bot-turn"]',
  'headers.authorization',
  'headers.cookie',
  '*.headers.authorization',
  '*.headers.cookie',
  'err.config.headers',
  '*.password',
  '*.*.password',
  '*.pass',
  '*.token',
  '*.*.token',
  '*.secret',
  '*.*.secret',
  '*.apiKey',
  '*.api_key',
  '*.authorization',
  '*.accessToken',
  '*.access_token',
  '*.refreshToken',
]

export function createLogger(
  env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>,
  service = 'api',
  destination?: pino.DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: env.LOG_LEVEL,
    base: { service },
    redact: LOG_REDACT_PATHS,
    ...(env.NODE_ENV === 'development' && !destination
      ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
      : {}),
  }
  return destination ? pino(options, destination) : pino(options)
}
