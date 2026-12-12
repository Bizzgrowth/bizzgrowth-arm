import { ok } from '@inmobiliaria/contracts'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/context'
import { httpCache, revalidationScope } from '../../src/middleware/http-cache'
import { securityHeaders } from '../../src/middleware/security-headers'

/** App mínima con el orden real: cabeceras de seguridad → caché HTTP → rutas. */
function app() {
  const a = new Hono<AppEnv>()
  a.use(securityHeaders())
  a.use(httpCache())
  let counter = 0
  a.get('/v1/properties', (c) => c.json(ok({ items: [1, 2, 3] })))
  a.get('/v1/leads/changing', (c) => c.json(ok({ n: ++counter })))
  a.get('/v1/api-keys', (c) => c.json(ok([{ id: 'k' }])))
  a.get('/v1/billing', (c) => c.json(ok({ plan: 'pro' })))
  a.get('/v1/geo/search', (c) => {
    c.header('Cache-Control', 'private, max-age=300')
    return c.json(ok([]))
  })
  a.get('/v1/properties/none', (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(ok([]))
  })
  a.get('/v1/properties/missing', (c) => c.json({ success: false }, 404))
  a.get('/v1/conversations/stream', (c) =>
    streamSSE(c, async (s) => {
      await s.writeSSE({ data: 'hola' })
    }),
  )
  a.get('/public/catalog/demo', (c) => {
    c.header('Cache-Control', 'public, max-age=60')
    return c.json(ok({ name: 'Demo' }))
  })
  a.post('/auth/sign-out', (c) => c.json({ success: true }))
  a.get('/auth/me', (c) => c.json(ok({ id: 'u' })))
  return a
}

describe('httpCache (ETag/304 en GET JSON)', () => {
  it('/v1 de operación: ETag débil, private no-cache, Vary y 304 con If-None-Match', async () => {
    const a = app()
    const first = await a.request('/v1/properties')
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag') ?? ''
    expect(etag).toMatch(/^W\/"[\w-]{27}"$/)
    expect(first.headers.get('cache-control')).toBe('private, no-cache')
    expect(first.headers.get('vary')).toContain('Cookie')
    expect(await first.json()).toEqual(ok({ items: [1, 2, 3] }))

    const again = await a.request('/v1/properties', { headers: { 'If-None-Match': etag } })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    expect(again.headers.get('etag')).toBe(etag)
    expect(again.headers.get('cache-control')).toBe('private, no-cache')
    // Cabeceras de seguridad también en el 304.
    expect(again.headers.get('x-content-type-options')).toBe('nosniff')
    // La comparación es débil: la forma fuerte también vale (algunos proxies quitan el W/).
    const strong = await a.request('/v1/properties', {
      headers: { 'If-None-Match': etag.slice(2) },
    })
    expect(strong.status).toBe(304)
  })

  it('si el cuerpo cambia, 200 con ETag nuevo', async () => {
    const a = app()
    const one = await a.request('/v1/leads/changing')
    const etag = one.headers.get('etag') ?? ''
    const two = await a.request('/v1/leads/changing', { headers: { 'If-None-Match': etag } })
    expect(two.status).toBe(200)
    expect(two.headers.get('etag')).not.toBe(etag)
  })

  it('lo sensible sigue no-store y sin ETag (API keys, facturación); no-store del manejador se respeta', async () => {
    const a = app()
    for (const p of ['/v1/api-keys', '/v1/billing', '/v1/properties/none']) {
      const res = await a.request(p)
      expect(res.headers.get('cache-control'), p).toBe('no-store')
      expect(res.headers.get('etag'), p).toBeNull()
    }
  })

  it('respeta la política del manejador y suma el ETag', async () => {
    const res = await app().request('/v1/geo/search')
    expect(res.headers.get('cache-control')).toBe('private, max-age=300')
    expect(res.headers.get('etag')).toMatch(/^W\//)
  })

  it('catálogo público: caché corta compartible + ETag, sin Vary por cookie', async () => {
    const a = app()
    const res = await a.request('/public/catalog/demo')
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    expect(res.headers.get('vary') ?? '').not.toContain('Cookie')
    const etag = res.headers.get('etag') ?? ''
    expect(
      (await a.request('/public/catalog/demo', { headers: { 'If-None-Match': etag } })).status,
    ).toBe(304)
  })

  it('nunca: errores, SSE ni /auth (no-store; cerrar sesión sin Clear-Site-Data, que lo hacía lento)', async () => {
    const a = app()
    const missing = await a.request('/v1/properties/missing')
    expect(missing.headers.get('etag')).toBeNull()
    const sse = await a.request('/v1/conversations/stream')
    expect(sse.headers.get('etag')).toBeNull()
    expect(await sse.text()).toContain('hola')
    const me = await a.request('/auth/me')
    expect(me.headers.get('cache-control')).toBe('no-store')
    expect(me.headers.get('etag')).toBeNull()
    const out = await a.request('/auth/sign-out', { method: 'POST' })
    expect(out.headers.get('clear-site-data')).toBeNull()
    expect(out.headers.get('cache-control')).toBe('no-store')
  })

  it('revalidationScope', () => {
    expect(revalidationScope('/v1/properties')).toBe('private')
    expect(revalidationScope('/v1/properties/abc/media')).toBe('private')
    expect(revalidationScope('/v1/propertiesx')).toBeNull()
    expect(revalidationScope('/v1/monitor/tool-health')).toBeNull()
    expect(revalidationScope('/v1/integrations')).toBeNull()
    expect(revalidationScope('/v1/users')).toBeNull()
    expect(revalidationScope('/public/catalog/x')).toBe('public')
    expect(revalidationScope('/auth/me')).toBeNull()
  })
})
