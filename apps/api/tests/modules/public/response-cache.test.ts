import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { CONSTANTS } from '../../../src/config/constants'
import type { AppEnv } from '../../../src/context'
import {
  cachedPublicJson,
  cacheKey,
  clearPublicResponseCache,
} from '../../../src/modules/public/response-cache'
import { PUBLIC_CACHE } from '../../../src/modules/public/routes'

/** App mínima: una ruta que cuenta cuántas veces se consulta "la base". */
function appWith(ttlSeconds: number, load: () => Promise<unknown>) {
  const app = new Hono<AppEnv>()
  app.get('/x', (c) =>
    cachedPublicJson(c, cacheKey('x', c.req.query()), ttlSeconds, PUBLIC_CACHE, load),
  )
  return app
}

describe('micro-caché de las lecturas públicas ', () => {
  afterEach(() => clearPublicResponseCache())

  it('cacheKey no depende del orden de los filtros e ignora los vacíos', () => {
    expect(cacheKey('portal', { city: 'Cali', page: 1, search: undefined })).toBe(
      cacheKey('portal', { page: 1, city: 'Cali' }),
    )
    expect(cacheKey('portal', { page: 1 })).not.toBe(cacheKey('portal', { page: 2 }))
  })

  it('misma consulta dentro de la ventana: una sola carga, mismo cuerpo y caché pública', async () => {
    let calls = 0
    const app = appWith(10, async () => ({ n: ++calls }))
    const a = await app.request('/x?city=Cali')
    const b = await app.request('/x?city=Cali')
    expect(calls).toBe(1)
    expect(await a.json()).toEqual({ success: true, data: { n: 1 } })
    expect(await b.json()).toEqual({ success: true, data: { n: 1 } })
    expect(b.headers.get('cache-control')).toBe(PUBLIC_CACHE)
    expect(b.headers.get('content-type')).toMatch(/application\/json/)
    await app.request('/x?city=Medellín')
    expect(calls).toBe(2)
  })

  it('no guarda errores (un 404 o un fallo se vuelve a consultar)', async () => {
    let calls = 0
    const app = appWith(10, async () => {
      calls++
      throw new Error('no existe')
    })
    expect((await app.request('/x')).status).toBe(500)
    expect((await app.request('/x')).status).toBe(500)
    expect(calls).toBe(2)
  })

  it('con ventana 0 (pruebas) consulta siempre', async () => {
    let calls = 0
    const app = appWith(0, async () => ({ n: ++calls }))
    await app.request('/x')
    await app.request('/x')
    expect(calls).toBe(2)
  })

  it('coherencia: navegador (max-age + stale-while-revalidate) + servidor ≤ 60 s', () => {
    const maxAge = Number(/max-age=(\d+)/.exec(PUBLIC_CACHE)?.[1])
    const swr = Number(/stale-while-revalidate=(\d+)/.exec(PUBLIC_CACHE)?.[1])
    expect(maxAge + swr + CONSTANTS.PUBLIC_RESPONSE_CACHE_SECONDS).toBeLessThanOrEqual(60)
  })
})
