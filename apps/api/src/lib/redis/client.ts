import { createHash } from 'node:crypto'
import { Redis } from 'ioredis'
import type { Logger } from '../logger'

/*
 * REDIS: contadores del limitador, bloqueos por intentos (login y 2FA), anti-replay de los
 * códigos TOTP y contadores con TTL. Redis es una OPTIMIZACIÓN con respaldo, nunca un punto único
 * de falla: si no está configurado (`REDIS_URL` vacía) o no responde, cada operación usa el
 * almacén de siempre (PostgreSQL) y la API sigue limitando (`preferRedis`).
 *
 * Cliente ioredis (puro JavaScript: va dentro del bundle, no es nativo) configurado para FALLAR
 * RÁPIDO: sin cola de comandos mientras no hay conexión (`enableOfflineQueue: false`), un
 * reintento como mucho y un tope por comando. Así una caída de Redis no frena las peticiones: la
 * primera que falla cae al respaldo en milisegundos y las siguientes ni lo intentan hasta que
 * vuelve la conexión (`ready()`). Se reconecta solo, con espera creciente hasta 5 s.
 *
 * La URL lleva la contraseña: nunca se registra (los errores de ioredis no la incluyen).
 */

export type RedisHealth = 'ok' | 'degradado'

/** Script Lua con su SHA-1 (EVALSHA; si Redis no lo tiene en caché, EVAL). */
export interface LuaScript {
  source: string
  sha: string
}

export function lua(source: string): LuaScript {
  return { source, sha: createHash('sha1').update(source).digest('hex') }
}

export interface RedisHandle {
  readonly client: Redis
  /** Conectado y autenticado: los comandos se envían ya (si no, el respaldo directamente). */
  ready(): boolean
  health(): RedisHealth
  /** Espera la conexión (arranque y pruebas); `false` si no llega a tiempo. */
  whenReady(timeoutMs?: number): Promise<boolean>
  /** Ejecuta un script Lua de forma atómica (un script = una operación indivisible en Redis). */
  script(s: LuaScript, keys: string[], args: (string | number)[]): Promise<unknown>
  /** Registra un fallo (como mucho una línea por minuto: con Redis caído serían miles). */
  reportError(err: unknown, what: string): void
  close(): Promise<void>
}

export interface RedisOptions {
  /** Tope por comando (ms). Más que esto = Redis "no responde" y se usa el respaldo. */
  commandTimeoutMs?: number
  connectTimeoutMs?: number
}

/** Valores de producción: un comando de Redis tarda < 1 ms en la red interna. */
const COMMAND_TIMEOUT_MS = 250
const CONNECT_TIMEOUT_MS = 2000
const MAX_RECONNECT_WAIT_MS = 5000
const ERROR_LOG_EVERY_MS = 60_000

export function createRedis(url: string, logger: Logger, options: RedisOptions = {}): RedisHandle {
  const log = logger.child({ module: 'redis' })
  const client = new Redis(url, {
    enableOfflineQueue: false,
    // Sin INFO al conectar: el usuario de Redis no tiene comandos administrativos (ACL).
    enableReadyCheck: false,
    disableClientInfo: true,
    maxRetriesPerRequest: 1,
    commandTimeout: options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS,
    connectTimeout: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
    retryStrategy: (times) => Math.min(200 * times, MAX_RECONNECT_WAIT_MS),
  })
  let lastErrorLog = 0
  let closing = false
  let wasReady = false

  function reportError(err: unknown, what: string) {
    const now = Date.now()
    if (now - lastErrorLog < ERROR_LOG_EVERY_MS) return
    lastErrorLog = now
    const message = err instanceof Error ? err.message : String(err)
    log.warn(
      { err: message, what },
      'Redis no disponible: se usa el almacén de respaldo (PostgreSQL)',
    )
  }

  client.on('ready', () => {
    wasReady = true
    log.info('Redis conectado')
  })
  client.on('error', (err: unknown) => reportError(err, 'conexión'))
  client.on('close', () => {
    if (!closing && wasReady) log.warn('Redis desconectado: se usa el almacén de respaldo')
    wasReady = false
  })

  const ready = () => client.status === 'ready'

  async function script(s: LuaScript, keys: string[], args: (string | number)[]) {
    try {
      return await client.evalsha(s.sha, keys.length, ...keys, ...args)
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('NOSCRIPT')) {
        return client.eval(s.source, keys.length, ...keys, ...args)
      }
      throw err
    }
  }

  function whenReady(timeoutMs = CONNECT_TIMEOUT_MS): Promise<boolean> {
    if (ready()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (value: boolean) => {
        clearTimeout(timer)
        client.off('ready', onReady)
        resolve(value)
      }
      const onReady = () => done(true)
      const timer = setTimeout(() => done(false), timeoutMs)
      client.on('ready', onReady)
    })
  }

  async function close() {
    closing = true
    try {
      await client.quit()
    } catch {
      client.disconnect()
    }
  }

  return {
    client,
    ready,
    health: () => (ready() ? 'ok' : 'degradado'),
    whenReady,
    script,
    reportError,
    close,
  }
}

/**
 * Usa Redis si está conectado; si no está o el comando falla, el respaldo (PostgreSQL o memoria).
 * El respaldo sigue LIMITANDO: una caída de Redis nunca deja la API sin límites.
 */
export async function preferRedis<T>(
  redis: Pick<RedisHandle, 'ready' | 'reportError'> | undefined,
  primary: () => Promise<T>,
  fallback: () => Promise<T>,
  what: string,
): Promise<T> {
  if (!redis?.ready()) return fallback()
  try {
    return await primary()
  } catch (err) {
    redis.reportError(err, what)
    return fallback()
  }
}

/** Hora del servidor de Redis en ms (en Lua): la misma para todas las réplicas de la API. */
export const LUA_NOW_MS =
  "local __t = redis.call('TIME')\nlocal now = tonumber(__t[1]) * 1000 + math.floor(tonumber(__t[2]) / 1000)\n"
