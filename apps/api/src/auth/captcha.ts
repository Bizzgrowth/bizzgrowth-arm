import { createHash } from 'node:crypto'
import type { CaptchaProvider } from '@inmobiliaria/contracts'
import type { Env } from '../config/env'
import { AppError } from '../lib/errors'
import type { Logger } from '../lib/logger'
import type { RateLimitStore } from '../middleware/rate-limit'

/**
 * Reto anti-bots (Cloudflare Turnstile o hCaptcha) de los formularios sin sesión: la solicitud
 * «Publica con nosotros» y el registro público (ASVS 2.4, 6.1; ISO A.8.26).
 *
 * FALLA CERRADO. En producción el reto es OBLIGATORIO (`captchaRequired`): si faltan las claves,
 * si son las de prueba del proveedor, si el token no llega, es inválido, es de otro sitio u otra
 * acción, o ya se usó, la petición se rechaza SIEMPRE con el mismo `400 CAPTCHA_FAILED` y no se
 * guarda nada. El motivo real solo queda en el log. La verificación ocurre en el servidor: quien
 * llame al endpoint sin pasar por la web no tiene cómo saltarla.
 *
 * En desarrollo y pruebas (`NODE_ENV` ≠ production) no se exige si no hay claves; con claves
 * (las reales o las de prueba oficiales de Turnstile) se verifica igual que en producción.
 */
const VERIFY_URL: Record<CaptchaProvider, string> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
}

/**
 * Claves de prueba que publica Cloudflare (siempre aprueban, siempre fallan…). Sirven en
 * desarrollo; en producción equivalen a NO tener reto (cualquiera pasa), así que no cuentan.
 */
const TEST_KEY_RE = /^[123]x0{20,}[0-9A-Za-z]{0,4}$/

/** Lo que dura un token de Turnstile/hCaptcha como mucho (un solo uso dentro de ese tiempo). */
const TOKEN_REPLAY_SECONDS = 600

/** Acciones (Turnstile `action`): el token de un formulario no vale para otro. */
export type CaptchaAction = 'partner-request' | 'register'

export const CAPTCHA_FAILED_MESSAGE =
  'No pudimos completar la verificación de seguridad. Recarga la página e inténtalo de nuevo'

export interface CaptchaConfig {
  provider: CaptchaProvider
  siteKey: string
  secretKey: string
}

type CaptchaEnv = Pick<
  Env,
  | 'CAPTCHA_PROVIDER'
  | 'CAPTCHA_SITE_KEY'
  | 'CAPTCHA_SECRET_KEY'
  | 'CAPTCHA_REQUIRED'
  | 'NODE_ENV'
  | 'PUBLIC_APP_URL'
  | 'BETTER_AUTH_TRUSTED_ORIGINS'
>

/** ¿El reto es obligatorio? Por defecto, sí en producción (`CAPTCHA_REQUIRED` lo fuerza). */
export function captchaRequired(env: Pick<Env, 'CAPTCHA_REQUIRED' | 'NODE_ENV'>): boolean {
  return env.CAPTCHA_REQUIRED ?? env.NODE_ENV === 'production'
}

const isTestKey = (key: string) => TEST_KEY_RE.test(key)

/**
 * Claves utilizables o `null`. Con el reto obligatorio, las claves de prueba del proveedor NO
 * cuentan (siempre aprobarían): es lo mismo que no tenerlas.
 */
export function captchaConfig(env: CaptchaEnv): CaptchaConfig | null {
  if (!env.CAPTCHA_PROVIDER || !env.CAPTCHA_SITE_KEY || !env.CAPTCHA_SECRET_KEY) return null
  if (
    captchaRequired(env) &&
    (isTestKey(env.CAPTCHA_SITE_KEY) || isTestKey(env.CAPTCHA_SECRET_KEY))
  ) {
    return null
  }
  return {
    provider: env.CAPTCHA_PROVIDER,
    siteKey: env.CAPTCHA_SITE_KEY,
    secretKey: env.CAPTCHA_SECRET_KEY,
  }
}

/** Nombres de host desde los que la web puede resolver el reto (los orígenes de la app). */
export function captchaHostnames(
  env: Pick<Env, 'PUBLIC_APP_URL' | 'BETTER_AUTH_TRUSTED_ORIGINS'>,
): Set<string> {
  const hosts = new Set<string>()
  for (const origin of [env.PUBLIC_APP_URL, ...env.BETTER_AUTH_TRUSTED_ORIGINS]) {
    try {
      hosts.add(new URL(origin).hostname.toLowerCase())
    } catch {
      // Origen mal escrito: no cuenta.
    }
  }
  return hosts
}

interface SiteverifyResponse {
  success?: boolean
  hostname?: string
  action?: string
  'error-codes'?: string[]
}

export interface VerifyOptions {
  /** Hosts válidos; vacío o sin definir = no se comprueba (claves de prueba en desarrollo). */
  hostnames?: ReadonlySet<string>
  /** Acción esperada (solo Turnstile la devuelve). */
  action?: CaptchaAction
  fetchImpl?: typeof fetch
}

/**
 * Verifica el token con el proveedor: `success`, `hostname` (el reto se resolvió en NUESTRO
 * sitio, no en otro con la misma clave pública) y `action`. Error de red, respuesta ilegible o
 * cualquier duda → `false` (falla cerrado). Un token ya usado lo rechaza el proveedor
 * (`timeout-or-duplicate`) y, antes, `enforceCaptcha` con su propia marca de un solo uso.
 */
export async function verifyCaptcha(
  config: CaptchaConfig,
  token: string | undefined,
  ip: string,
  log: Logger,
  options: VerifyOptions = {},
): Promise<boolean> {
  if (!token) return false
  const body = new URLSearchParams({ secret: config.secretKey, response: token })
  if (ip && ip !== 'unknown') body.set('remoteip', ip)
  try {
    const res = await (options.fetchImpl ?? fetch)(VERIFY_URL[config.provider], {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(5000),
    })
    const data = (await res.json().catch(() => null)) as SiteverifyResponse | null
    if (data?.success !== true) {
      log.warn(
        { provider: config.provider, errores: data?.['error-codes'] },
        'reto anti-bots: el proveedor rechazó el token',
      )
      return false
    }
    const hostnames = options.hostnames
    if (hostnames?.size && !hostnames.has((data.hostname ?? '').toLowerCase())) {
      log.warn({ provider: config.provider, hostname: data.hostname }, 'reto anti-bots: otro sitio')
      return false
    }
    // hCaptcha no devuelve `action`; Turnstile sí cuando el widget la envía.
    if (options.action && config.provider === 'turnstile' && data.action !== options.action) {
      log.warn({ provider: config.provider, action: data.action }, 'reto anti-bots: otra acción')
      return false
    }
    return true
  } catch (err) {
    log.warn({ err, provider: config.provider }, 'no se pudo verificar el reto anti-bots')
    return false
  }
}

const failed = () => new AppError(400, 'CAPTCHA_FAILED', CAPTCHA_FAILED_MESSAGE)

export interface EnforceCaptchaInput {
  token: string | undefined
  ip: string | null
  action: CaptchaAction
  fetchImpl?: typeof fetch
}

/**
 * Exige el reto antes de aceptar un formulario sin sesión. Lanza SIEMPRE el mismo error
 * (`400 CAPTCHA_FAILED`, mismo mensaje) por cualquier causa; sin reto obligatorio y sin claves
 * (desarrollo/pruebas) deja pasar.
 */
export async function enforceCaptcha(
  deps: { env: CaptchaEnv; logger: Logger; rateLimiter: { store: RateLimitStore } },
  input: EnforceCaptchaInput,
): Promise<void> {
  const log = deps.logger.child({ module: 'captcha', action: input.action })
  const config = captchaConfig(deps.env)
  if (!config) {
    if (!captchaRequired(deps.env)) return
    // Producción sin claves (o con las de prueba): el formulario queda cerrado, no abierto.
    log.error('reto anti-bots obligatorio sin claves válidas: formulario rechazado')
    throw failed()
  }
  const token = input.token?.trim()
  if (!token) {
    log.warn({ ip: input.ip }, 'reto anti-bots: petición sin token')
    throw failed()
  }
  // Un solo uso (anti-replay): la marca se toma ANTES de consultar al proveedor, en el almacén
  // compartido del limitador (dos peticiones simultáneas con el mismo token: pasa una). Se
  // guarda el hash, nunca el token.
  const mark = createHash('sha256').update(token).digest('hex')
  const first = await deps.rateLimiter.store.take(`captcha-token:${mark}`, 1, TOKEN_REPLAY_SECONDS)
  if (!first.allowed) {
    log.warn({ ip: input.ip }, 'reto anti-bots: token repetido')
    throw failed()
  }
  // Con claves de prueba (solo fuera de producción) el proveedor responde otro host: no se compara.
  const testKeys = isTestKey(config.secretKey) || isTestKey(config.siteKey)
  const valid = await verifyCaptcha(config, token, input.ip ?? '', log, {
    hostnames: testKeys ? undefined : captchaHostnames(deps.env),
    action: testKeys ? undefined : input.action,
    fetchImpl: input.fetchImpl,
  })
  if (!valid) throw failed()
}
