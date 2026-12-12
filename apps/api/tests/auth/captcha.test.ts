import pino from 'pino'
import { describe, expect, it } from 'vitest'
import {
  CAPTCHA_FAILED_MESSAGE,
  captchaConfig,
  captchaHostnames,
  captchaRequired,
  enforceCaptcha,
  verifyCaptcha,
} from '../../src/auth/captcha'
import { AppError } from '../../src/lib/errors'
import { MemoryRateLimitStore } from '../../src/middleware/rate-limit'
import { loadTestEnv } from '../../src/test-env'

/*
 * el reto anti-bots FALLA CERRADO. En producción es obligatorio; sin claves, con las de
 * prueba del proveedor, sin token, con token inválido, de otro sitio, de otra acción o repetido,
 * el error es SIEMPRE el mismo (400 CAPTCHA_FAILED, mismo mensaje).
 */
const log = pino({ level: 'silent' })
const KEYS = {
  CAPTCHA_PROVIDER: 'turnstile',
  CAPTCHA_SITE_KEY: '0x4AAAAAAAclaveDelSitio',
  CAPTCHA_SECRET_KEY: '0x4AAAAAAAclaveSecretaDelServidor',
}
/** Claves de prueba oficiales de Turnstile (siempre aprueban). */
const TEST_KEYS = {
  CAPTCHA_PROVIDER: 'turnstile',
  CAPTCHA_SITE_KEY: '1x00000000000000000000AA',
  CAPTCHA_SECRET_KEY: '1x0000000000000000000000000000000AA',
}

const siteverify = (reply: unknown, calls: URLSearchParams[] = []): typeof fetch =>
  (async (_url: unknown, init?: RequestInit) => {
    calls.push(init?.body as URLSearchParams)
    return new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

const deps = (env: Record<string, string>) => ({
  env: loadTestEnv(env),
  logger: log,
  rateLimiter: { store: new MemoryRateLimitStore() },
})

async function failure(run: Promise<void>) {
  const err = await run.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(AppError)
  const e = err as AppError
  return { status: e.status, code: e.code, message: e.message, details: e.details }
}
const GENERIC = {
  status: 400,
  code: 'CAPTCHA_FAILED',
  message: CAPTCHA_FAILED_MESSAGE,
  details: undefined,
}

describe('reto anti-bots: cuándo es obligatorio', () => {
  it('obligatorio por defecto en producción; no en desarrollo ni pruebas; CAPTCHA_REQUIRED manda', () => {
    expect(captchaRequired(loadTestEnv({ NODE_ENV: 'production' }))).toBe(true)
    expect(captchaRequired(loadTestEnv({ NODE_ENV: 'development' }))).toBe(false)
    expect(captchaRequired(loadTestEnv())).toBe(false)
    expect(captchaRequired(loadTestEnv({ CAPTCHA_REQUIRED: 'true' }))).toBe(true)
    expect(
      captchaRequired(loadTestEnv({ NODE_ENV: 'production', CAPTCHA_REQUIRED: 'false' })),
    ).toBe(false)
  })

  it('las claves de prueba del proveedor no cuentan cuando el reto es obligatorio', () => {
    expect(captchaConfig(loadTestEnv({ ...TEST_KEYS, NODE_ENV: 'production' }))).toBeNull()
    expect(captchaConfig(loadTestEnv(TEST_KEYS))?.provider).toBe('turnstile')
    expect(captchaConfig(loadTestEnv({ ...KEYS, NODE_ENV: 'production' }))?.siteKey).toBe(
      KEYS.CAPTCHA_SITE_KEY,
    )
    // Falta cualquiera de las tres: sin reto utilizable.
    expect(captchaConfig(loadTestEnv({ ...KEYS, CAPTCHA_SECRET_KEY: '' }))).toBeNull()
    expect(captchaConfig(loadTestEnv({ ...KEYS, CAPTCHA_SITE_KEY: '' }))).toBeNull()
  })

  it('los hosts válidos salen de los orígenes de la app', () => {
    const env = loadTestEnv({
      PUBLIC_APP_URL: 'https://arm.example.com',
      BETTER_AUTH_TRUSTED_ORIGINS: 'https://www.arm.example.com,https://otro.example:8443',
    })
    expect([...captchaHostnames(env)].sort()).toEqual([
      'arm.example.com',
      'otro.example',
      'www.arm.example.com',
    ])
  })
})

describe('verifyCaptcha', () => {
  const config = { provider: 'turnstile' as const, siteKey: 's', secretKey: 'k' }
  const hostnames = new Set(['arm.example.com'])
  const opts = { hostnames, action: 'partner-request' as const }
  const good = { success: true, hostname: 'arm.example.com', action: 'partner-request' }

  it('acepta solo success + host propio + acción esperada, y manda secreto, token e IP', async () => {
    const calls: URLSearchParams[] = []
    const ok = await verifyCaptcha(config, 'tok', '203.0.113.9', log, {
      ...opts,
      fetchImpl: siteverify(good, calls),
    })
    expect(ok).toBe(true)
    expect(Object.fromEntries(calls[0] ?? [])).toEqual({
      secret: 'k',
      response: 'tok',
      remoteip: '203.0.113.9',
    })
  })

  it.each([
    ['success false', { ...good, success: false, 'error-codes': ['invalid-input-response'] }],
    ['token repetido en el proveedor', { success: false, 'error-codes': ['timeout-or-duplicate'] }],
    ['resuelto en otro sitio', { ...good, hostname: 'sitio-del-atacante.example' }],
    ['sin hostname', { success: true, action: 'partner-request' }],
    ['otra acción', { ...good, action: 'register' }],
    ['sin acción', { success: true, hostname: 'arm.example.com' }],
    ['respuesta ilegible', 'no es json'],
  ])('rechaza: %s', async (_name, reply) => {
    expect(
      await verifyCaptcha(config, 'tok', '', log, { ...opts, fetchImpl: siteverify(reply) }),
    ).toBe(false)
  })

  it('sin token no consulta al proveedor; un fallo de red es un rechazo (falla cerrado)', async () => {
    const calls: URLSearchParams[] = []
    expect(
      await verifyCaptcha(config, undefined, '', log, { fetchImpl: siteverify(good, calls) }),
    ).toBe(false)
    expect(calls).toHaveLength(0)
    const down = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    expect(await verifyCaptcha(config, 'tok', '', log, { ...opts, fetchImpl: down })).toBe(false)
  })
})

describe('enforceCaptcha: mismo error genérico por cualquier causa', () => {
  const prod = { ...KEYS, CAPTCHA_REQUIRED: 'true', PUBLIC_APP_URL: 'https://arm.example.com' }
  const good = { success: true, hostname: 'arm.example.com', action: 'partner-request' }
  const input = (token: string | undefined, fetchImpl: typeof fetch) => ({
    token,
    ip: '203.0.113.9',
    action: 'partner-request' as const,
    fetchImpl,
  })

  it('obligatorio sin claves (o con las de prueba): rechaza sin consultar a nadie', async () => {
    const calls: URLSearchParams[] = []
    const fetchImpl = siteverify(good, calls)
    expect(
      await failure(enforceCaptcha(deps({ CAPTCHA_REQUIRED: 'true' }), input('t', fetchImpl))),
    ).toEqual(GENERIC)
    expect(
      await failure(
        enforceCaptcha(deps({ ...TEST_KEYS, CAPTCHA_REQUIRED: 'true' }), input('t', fetchImpl)),
      ),
    ).toEqual(GENERIC)
    expect(calls).toHaveLength(0)
  })

  it('token ausente, vacío, inválido, de otro sitio o de otra acción: idéntico', async () => {
    const d = deps(prod)
    expect(await failure(enforceCaptcha(d, input(undefined, siteverify(good))))).toEqual(GENERIC)
    expect(await failure(enforceCaptcha(d, input('   ', siteverify(good))))).toEqual(GENERIC)
    expect(await failure(enforceCaptcha(d, input('malo', siteverify({ success: false }))))).toEqual(
      GENERIC,
    )
    expect(
      await failure(
        enforceCaptcha(d, input('ajeno', siteverify({ ...good, hostname: 'otro.example' }))),
      ),
    ).toEqual(GENERIC)
    expect(
      await failure(
        enforceCaptcha(d, input('accion', siteverify({ ...good, action: 'register' }))),
      ),
    ).toEqual(GENERIC)
  })

  it('un token válido sirve UNA vez (también con dos peticiones a la vez)', async () => {
    const d = deps(prod)
    const calls: URLSearchParams[] = []
    await expect(enforceCaptcha(d, input('uno', siteverify(good, calls)))).resolves.toBeUndefined()
    expect(await failure(enforceCaptcha(d, input('uno', siteverify(good, calls))))).toEqual(GENERIC)
    // El repetido ni siquiera llega al proveedor.
    expect(calls).toHaveLength(1)
    const both = await Promise.allSettled([
      enforceCaptcha(d, input('dos', siteverify(good))),
      enforceCaptcha(d, input('dos', siteverify(good))),
    ])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it('desarrollo y pruebas: sin claves no se exige; con las de prueba se verifica sin comparar host', async () => {
    await expect(
      enforceCaptcha(deps({}), input(undefined, siteverify({ success: false }))),
    ).resolves.toBeUndefined()
    const dev = deps(TEST_KEYS)
    await expect(
      enforceCaptcha(
        dev,
        input('XXXX.DUMMY.TOKEN.XXXX', siteverify({ success: true, hostname: 'example.com' })),
      ),
    ).resolves.toBeUndefined()
    expect(await failure(enforceCaptcha(dev, input(undefined, siteverify(good))))).toEqual(GENERIC)
  })
})
