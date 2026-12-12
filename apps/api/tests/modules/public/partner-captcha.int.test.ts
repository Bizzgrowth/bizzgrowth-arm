import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CAPTCHA_FAILED_MESSAGE } from '../../../src/auth/captcha'
import { buildIntApp, type IntApp, ORIGIN, TEST_DOMAIN, uniq } from '../../support/int-app'

/*
 * «Publica con nosotros» con el reto anti-bots OBLIGATORIO (como en producción). Llamando
 * al endpoint directamente (sin la web) no hay forma de saltarlo: sin claves en el servidor, sin
 * token, con token inválido, de otro sitio o repetido → el MISMO 400 genérico y nada guardado.
 */
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const HOST = new URL(ORIGIN).hostname
const FAILED = {
  success: false,
  error: { code: 'CAPTCHA_FAILED', message: CAPTCHA_FAILED_MESSAGE },
}

const body = (over: Record<string, unknown> = {}) => ({
  companyName: `Inmobiliaria Reto ${uniq()}`,
  contactName: 'Laura Gómez',
  email: `reto-${uniq()}@${TEST_DOMAIN}`,
  phone: '+57 300 555 0199',
  cities: 'Medellín',
  propertyRange: '21-100',
  consent: true,
  ...over,
})

const post = (t: IntApp, json: unknown) =>
  t.app.request('/public/portal/partner-requests', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
      origin: ORIGIN,
    },
    body: JSON.stringify(json),
  })

const rowsFor = (t: IntApp, email: string) =>
  t.admin<{ id: string }[]>`select id from public.partner_requests where email = ${email}`

/** Simula a Cloudflare: cada token tiene su respuesta; el resto de `fetch` no se toca. */
function stubSiteverify(replies: Record<string, unknown>) {
  const seen: string[] = []
  const real = globalThis.fetch
  vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) !== SITEVERIFY) return real(input, init)
    const token = new URLSearchParams(String(init?.body ?? '')).get('response') ?? ''
    seen.push(token)
    return new Response(JSON.stringify(replies[token] ?? { success: false }), {
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch)
  return seen
}

const apps: IntApp[] = []
const build = async (env: Record<string, string>) => {
  const t = await buildIntApp(
    { RATE_LIMIT_ENABLED: 'true', CAPTCHA_REQUIRED: 'true', ...env },
    { constants: { RATE_LIMIT_MAX: 1000 } },
  )
  apps.push(t)
  return t
}

afterEach(() => vi.unstubAllGlobals())
afterAll(async () => {
  const [first] = apps
  if (first) {
    await first.su`delete from public.partner_requests where email like ${`reto-%@${TEST_DOMAIN}`}`
  }
  await Promise.all(apps.map((t) => t.close()))
})

describe('reto obligatorio SIN claves en el servidor (producción mal configurada)', () => {
  let t: IntApp
  beforeAll(async () => {
    t = await build({})
  })

  it('la configuración pública lo dice: obligatorio y sin reto disponible', async () => {
    const res = await t.app.request('/auth/config')
    const json = (await res.json()) as { data: { captcha: unknown; captchaRequired: boolean } }
    expect(json.data).toMatchObject({ captcha: null, captchaRequired: true })
  })

  it('rechaza toda solicitud (con o sin token) con el error genérico y no guarda nada', async () => {
    const seen = stubSiteverify({ cualquiera: { success: true, hostname: HOST } })
    for (const extra of [{}, { captchaToken: 'cualquiera' }]) {
      const b = body(extra)
      const res = await post(t, b)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual(FAILED)
      expect(await rowsFor(t, b.email)).toHaveLength(0)
    }
    // Sin claves no hay a quién preguntar: ni se intenta.
    expect(seen).toHaveLength(0)
    expect(t.outbox).toHaveLength(0)
  })
})

describe('reto obligatorio con claves', () => {
  let t: IntApp
  const good = { success: true, hostname: HOST, action: 'partner-request' }
  beforeAll(async () => {
    t = await build({
      CAPTCHA_PROVIDER: 'turnstile',
      CAPTCHA_SITE_KEY: '0x4AAAAAAAclaveDelSitio',
      CAPTCHA_SECRET_KEY: '0x4AAAAAAAclaveSecretaDelServidor',
    })
  })

  it('la configuración pública entrega la clave del sitio, nunca la secreta', async () => {
    const res = await t.app.request('/auth/config')
    const text = await res.text()
    expect(JSON.parse(text).data).toMatchObject({
      captcha: { provider: 'turnstile', siteKey: '0x4AAAAAAAclaveDelSitio' },
      captchaRequired: true,
    })
    expect(text).not.toContain('claveSecreta')
  })

  it('token ausente, inválido, de otro sitio y de otra acción: mismo cuerpo, nada guardado', async () => {
    stubSiteverify({
      'otro-sitio': { ...good, hostname: 'sitio-del-atacante.example' },
      'otra-accion': { ...good, action: 'register' },
    })
    const cases = [
      {},
      { captchaToken: '' },
      { captchaToken: 'inventado' },
      { captchaToken: 'otro-sitio' },
      { captchaToken: 'otra-accion' },
    ]
    const bodies: string[] = []
    for (const extra of cases) {
      const b = body(extra)
      const res = await post(t, b)
      expect(res.status).toBe(400)
      bodies.push(await res.text())
      expect(await rowsFor(t, b.email)).toHaveLength(0)
    }
    expect(new Set(bodies).size).toBe(1)
    expect(JSON.parse(bodies[0] ?? '{}')).toEqual(FAILED)
  })

  it('token válido: se guarda; el MISMO token otra vez (replay): rechazado y sin fila nueva', async () => {
    const seen = stubSiteverify({ valido: good })
    const b = body({ captchaToken: 'valido' })
    const res = await post(t, b)
    expect(res.status).toBe(202)
    expect(await rowsFor(t, b.email)).toHaveLength(1)

    const again = body({ captchaToken: 'valido' })
    const replay = await post(t, again)
    expect(replay.status).toBe(400)
    expect(await replay.json()).toEqual(FAILED)
    expect(await rowsFor(t, again.email)).toHaveLength(0)
    // El repetido lo corta la API antes de consultar al proveedor.
    expect(seen).toEqual(['valido'])
  })

  it('si el proveedor no responde, falla cerrado', async () => {
    const real = globalThis.fetch
    vi.stubGlobal('fetch', (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === SITEVERIFY) throw new Error('ECONNRESET')
      return real(input, init)
    }) as typeof fetch)
    const b = body({ captchaToken: 'con-el-proveedor-caido' })
    const res = await post(t, b)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual(FAILED)
    expect(await rowsFor(t, b.email)).toHaveLength(0)
  })
})
