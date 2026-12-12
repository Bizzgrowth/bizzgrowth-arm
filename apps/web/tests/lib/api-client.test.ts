import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  ApiError,
  api,
  apiRequest,
  buildUrl,
  isApiError,
  onUnauthorized,
} from '../../src/lib/api-client'

function stubFetch(response: Response | Error) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => onUnauthorized(undefined))

describe('apiRequest — sobre { success, data }', () => {
  it('devuelve data validada con el esquema', async () => {
    stubFetch(Response.json({ success: true, data: { id: '1', price: '150000.00' } }))
    const schema = z.object({ id: z.string(), price: z.coerce.number() })
    const data = await api.get('/properties/1', { schema })
    expect(data).toEqual({ id: '1', price: 150000 })
  })

  it('devuelve data sin validar si no hay esquema', async () => {
    stubFetch(Response.json({ success: true, data: [1, 2] }))
    expect(await apiRequest('/x')).toEqual([1, 2])
  })

  it('envía cookies, JSON y método correctos', async () => {
    const fetchFn = stubFetch(Response.json({ success: true, data: null }))
    await api.post('/leads', { name: 'Ana' })
    const [url, init] = fetchFn.mock.calls[0] ?? []
    expect(url).toBe('/api/leads')
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('include')
    expect(init?.body).toBe(JSON.stringify({ name: 'Ana' }))
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('lanza ApiError tipado con el error del sobre', async () => {
    stubFetch(
      Response.json(
        {
          success: false,
          error: { code: 'NOT_FOUND', message: 'No existe', details: { id: '9' } },
        },
        { status: 404 },
      ),
    )
    const err = await api.get('/properties/9').catch((e: unknown) => e)
    expect(isApiError(err)).toBe(true)
    const e = err as ApiError
    expect(e).toBeInstanceOf(ApiError)
    expect(e.status).toBe(404)
    expect(e.code).toBe('NOT_FOUND')
    expect(e.message).toBe('No existe')
    expect(e.details).toEqual({ id: '9' })
    expect(e.isNotFound).toBe(true)
  })

  it('trata { success: false } con HTTP 200 como error', async () => {
    stubFetch(Response.json({ success: false, error: { code: 'X', message: 'falló' } }))
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'X', status: 200 })
  })

  it('usa un mensaje por defecto si la respuesta de error no trae sobre', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }))
    await expect(api.get('/x')).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_502',
      message: 'Ocurrió un error inesperado',
    })
    stubFetch(new Response('', { status: 403 }))
    await expect(api.get('/x')).rejects.toMatchObject({
      message: 'No tienes permisos para esta acción',
    })
  })

  it('avisa al manejador de 401', async () => {
    const handler = vi.fn()
    onUnauthorized(handler)
    stubFetch(
      Response.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'x' } },
        { status: 401 },
      ),
    )
    await expect(api.get('/x')).rejects.toBeInstanceOf(ApiError)
    expect(handler).toHaveBeenCalledOnce()
    const received = handler.mock.calls[0]?.[0] as ApiError | undefined
    expect(received?.isUnauthorized).toBe(true)
  })

  it('rechaza datos que no cumplen el esquema', async () => {
    stubFetch(Response.json({ success: true, data: { id: 1 } }))
    await expect(api.get('/x', { schema: z.object({ id: z.string() }) })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    })
  })

  it('rechaza respuestas OK sin sobre', async () => {
    stubFetch(Response.json({ id: 1 }))
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('convierte fallos de red en NETWORK_ERROR (status 0)', async () => {
    stubFetch(new TypeError('Failed to fetch'))
    const e = (await api.get('/x').catch((x: unknown) => x)) as ApiError
    expect(e.code).toBe('NETWORK_ERROR')
    expect(e.isNetworkError).toBe(true)
  })

  it('204 devuelve undefined', async () => {
    stubFetch(new Response(null, { status: 204 }))
    expect(await api.delete('/x/1')).toBeUndefined()
  })
})

describe('buildUrl', () => {
  it('serializa query omitiendo vacíos y repitiendo arrays', () => {
    expect(
      buildUrl('/props', { q: 'casa', page: 2, empty: '', none: undefined, tag: ['a', 'b'] }),
    ).toBe('/api/props?q=casa&page=2&tag=a&tag=b')
    expect(buildUrl('props')).toBe('/api/props')
  })
})
