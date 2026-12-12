import { type Health, healthSchema } from '@inmobiliaria/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { buildUnitApp } from './support/unit-app'

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()))
})

function build(opts: Parameters<typeof buildUnitApp>[0] = {}) {
  const built = buildUnitApp(opts)
  closers.push(built.close)
  return built.app
}

describe('GET /health', () => {
  it('responde ok cuando la base contesta', async () => {
    const res = await build().request('/health')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-request-id')).toBeTruthy()
    const body = (await res.json()) as { success: boolean; data: Health }
    expect(body.success).toBe(true)
    const health = healthSchema.parse(body.data)
    expect(health.checks.db).toBe('ok')
    // Pública: sin versión ni tiempo activo (no da pistas de la versión desplegada).
    expect(health.version).toBeUndefined()
    expect(health.uptimeSeconds).toBeUndefined()
  })

  it('responde 503 degradado cuando la base falla', async () => {
    const app = build({
      ping: async () => {
        throw new Error('sin conexión')
      },
    })
    const res = await app.request('/health')
    expect(res.status).toBe(503)
    const body = (await res.json()) as { success: boolean; data: Health }
    expect(body.data.checks.db).toBe('error')
  })

  it('responde 503 degradado cuando la cola pg-boss no responde ', async () => {
    const res = await build({ jobsHealth: () => 'error' }).request('/health')
    expect(res.status).toBe(503)
    const body = (await res.json()) as { success: boolean; data: Health }
    expect(body.data.status).toBe('degraded')
    expect(body.data.checks).toEqual({ db: 'ok', jobs: 'error' })
  })

  it('informa la cola sana o apagada sin degradar la salud', async () => {
    for (const jobs of ['ok', 'disabled'] as const) {
      const res = await build({ jobsHealth: () => jobs }).request('/health')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { success: boolean; data: Health }
      expect(healthSchema.parse(body.data).checks).toEqual({ db: 'ok', jobs })
    }
  })

  it('por fuera (a través del proxy) solo dice el estado y la base: ni cola ni Redis ', async () => {
    const app = build({ jobsHealth: () => 'ok' })
    const outside = await app.request('/health', { headers: { 'x-forwarded-for': '203.0.113.7' } })
    expect(outside.status).toBe(200)
    const body = (await outside.json()) as { data: Health }
    expect(healthSchema.parse(body.data)).toEqual({
      status: 'ok',
      service: 'api',
      checks: { db: 'ok' },
    })
    // Por la red interna (healthcheck, sin cabecera del proxy) sigue el detalle.
    const inside = (await (await app.request('/health')).json()) as { data: Health }
    expect(inside.data.checks).toEqual({ db: 'ok', jobs: 'ok' })
    // La cola caída sí cambia el estado por fuera (503), sin decir qué pieza falló.
    const down = await build({ jobsHealth: () => 'error' }).request('/health', {
      headers: { 'x-forwarded-for': '203.0.113.7' },
    })
    expect(down.status).toBe(503)
    expect(((await down.json()) as { data: Health }).data.checks).toEqual({ db: 'ok' })
  })

  it('devuelve el error uniforme en rutas inexistentes (sin eco de la ruta)', async () => {
    const res = await build().request('/no-existe')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    })
  })

  it('no expone X-Powered-By ni versión en las cabeceras', async () => {
    const res = await build().request('/health')
    expect(res.headers.get('x-powered-by')).toBeNull()
    expect(res.headers.get('server')).toBeNull()
  })

  it('toda ruta registrada declara su permiso (si no, createApp lanza)', () => {
    // build() ya ejecutó assertRoutePolicies; si faltara un permiso, no habría app.
    expect(build().routes.length).toBeGreaterThan(100)
  })

  it('aplica cabeceras de seguridad y CORS del frontend', async () => {
    const res = await build().request('/health', { headers: { Origin: 'http://localhost:5180' } })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5180')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })

  it('no refleja orígenes ajenos en CORS', async () => {
    const res = await build().request('/health', {
      headers: { Origin: 'https://malicioso.example' },
    })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('respeta un X-Request-Id entrante', async () => {
    const res = await build().request('/health', { headers: { 'X-Request-Id': 'abc-123' } })
    expect(res.headers.get('x-request-id')).toBe('abc-123')
  })
})

describe('límite por IP en TODO lo público ', () => {
  const env = { RATE_LIMIT_ENABLED: 'true' }
  const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } })

  it('/health desde Internet cuenta en el límite por IP; el healthcheck interno no', async () => {
    const app = build({ env, constants: { RATE_LIMIT_MAX: 3 } })
    for (let i = 0; i < 3; i++)
      expect((await app.request('/health', from('203.0.113.8'))).status).toBe(200)
    const blocked = await app.request('/health', from('203.0.113.8'))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBeTruthy()
    // Otra IP tiene su propio cupo y el healthcheck (sin proxy) nunca se limita.
    expect((await app.request('/health', from('203.0.113.9'))).status).toBe(200)
    for (let i = 0; i < 6; i++) expect((await app.request('/health')).status).toBe(200)
  })

  it('/media tiene su propia cubeta por IP (IPv6 por /64) y no gasta la de la API', async () => {
    const app = build({ env, constants: { RATE_LIMIT_MAX: 2, RATE_LIMIT_MEDIA_MAX: 3 } })
    const media = (ip: string) => app.request('/media/no/existe.pdf', from(ip))
    for (let i = 0; i < 3; i++) expect((await media('2001:db8:1:2::1')).status).toBe(404)
    // Rotar dentro del mismo /64 no da cupo nuevo.
    expect((await media('2001:db8:1:2:ffff::9')).status).toBe(429)
    expect((await media('2001:db8:1:3::1')).status).toBe(404)
    // La cubeta general de esa misma red sigue intacta.
    expect((await app.request('/auth/config', from('2001:db8:1:2::1'))).status).toBe(200)
  })

  it('rutas públicas y de acceso: mismas reglas (catálogo, portal, SEO, configuración, login)', async () => {
    const paths: [string, RequestInit][] = [
      ['/auth/config', {}],
      ['/seo/robots.txt', {}],
      ['/public/portal/properties', {}],
      ['/v1/openapi.json', {}],
      ['/auth/sign-in/email', { method: 'POST' }],
      ['/auth/request-password-reset', { method: 'POST' }],
      ['/auth/two-factor/verify-totp', { method: 'POST' }],
      ['/public/portal/partner-requests', { method: 'POST' }],
      ['/no-existe', {}],
    ]
    for (const [path, init] of paths) {
      const app = build({ env, constants: { RATE_LIMIT_MAX: 1 } })
      const ip = from('198.51.100.77')
      await app.request('/auth/config', ip)
      const res = await app.request(path, { ...init, ...ip })
      expect(res.status, path).toBe(429)
      expect(((await res.json()) as { error: { code: string } }).error.code, path).toBe(
        'RATE_LIMITED',
      )
    }
  })
})

describe('errores sin detalles internos ', () => {
  it('un fallo inesperado responde el 500 genérico: sin pila, tablas, rutas ni mensaje del error', async () => {
    const app = build({
      ping: async () => {
        throw new Error('relation "public.partner_requests" does not exist at /app/dist/x.mjs:12')
      },
    })
    // /health captura el fallo de la base: 503 con el estado, sin el mensaje.
    const health = await (await app.request('/health')).text()
    expect(health).not.toMatch(/relation|partner_requests|dist|\.mjs|stack/i)
    // JSON mal formado y cuerpo de otro tipo: mensajes propios, sin eco de lo enviado.
    const bad = await app.request('/public/portal/partner-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"companyName": <script>',
    })
    expect(bad.status).toBe(400)
    const text = await bad.text()
    expect(text).not.toMatch(/script|SyntaxError|Unexpected|position|at /)
    expect(JSON.parse(text).success).toBe(false)
  })

  it('ninguna respuesta trae cabeceras que identifiquen el software', async () => {
    const app = build()
    for (const path of ['/health', '/auth/config', '/no-existe', '/seo/robots.txt']) {
      const res = await app.request(path)
      for (const h of ['server', 'x-powered-by', 'via', 'x-aspnet-version', 'x-runtime']) {
        expect(res.headers.get(h), `${path} ${h}`).toBeNull()
      }
    }
  })
})

describe('límite de cuerpo (revisión 6.2, SEC-03)', () => {
  const big = () => new Uint8Array(4096).fill(0x41)
  const constants = { BODY_LIMIT_BYTES: 1024 }

  it('un Content-Type multipart no salta el límite fuera de /v1 (webhooks sin sesión)', async () => {
    for (const path of ['/webhooks/stripe', '/internal/bot/log-conversation']) {
      const res = await build({ constants }).request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
        body: big(),
      })
      expect(res.status, path).toBe(413)
    }
  })

  it('tampoco con el tipo de las partes de tus', async () => {
    const res = await build({ constants }).request('/webhooks/stripe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/offset+octet-stream' },
      body: big(),
    })
    expect(res.status).toBe(413)
  })
})
