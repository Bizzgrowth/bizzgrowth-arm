import { describe, expect, it } from 'vitest'
import { createAiClient } from '../../src/integrations/ai/client'
import { createMemoryQueue } from '../../src/integrations/runtime'
import { fakeFetch, jsonResponse } from '../../src/integrations/testing'
import { approximateCoordinates } from '../../src/integrations/wasi/client'

describe('utilidades de Wasi', () => {
  it('pin aproximado: desplaza entre ~150 y ~400 m, determinista', () => {
    const a = approximateCoordinates(6.2, -75.57, 'abc')
    expect(approximateCoordinates(6.2, -75.57, 'abc')).toEqual(a)
    const dLat = (Number(a.latitude) - 6.2) * 111_320
    const dLng = (Number(a.longitude) + 75.57) * 111_320 * Math.cos((6.2 * Math.PI) / 180)
    const dist = Math.hypot(dLat, dLng)
    expect(dist).toBeGreaterThan(140)
    expect(dist).toBeLessThan(410)
  })
})

describe('cliente del servicio de IA', () => {
  it('envía X-Internal-Token y traduce errores a UpstreamError con el código', async () => {
    const f = fakeFetch(
      (r) =>
        r.url.endsWith('/health')
          ? jsonResponse({
              success: true,
              data: { status: 'ok', ai_configured: false, fake_mode: false, integrations: {} },
            })
          : null,
      (r) =>
        r.url.endsWith('/agent/run')
          ? jsonResponse(
              {
                success: false,
                error: { code: 'AI_NOT_CONFIGURED', message: 'Falta GOOGLE_API_KEY' },
              },
              503,
            )
          : null,
    )
    const ai = createAiClient({
      baseUrl: 'http://ai:4200',
      token: 'tok-1234567890123456',
      fetch: f.fetch,
    })
    expect((await ai.health()).ai_configured).toBe(false)
    await expect(ai.runAgent({} as never)).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('AI_NOT_CONFIGURED'),
    })
    expect(f.calls[1]?.headers['x-internal-token']).toBe('tok-1234567890123456')
  })
})

describe('cola en memoria', () => {
  it('respeta singletonKey y ejecuta en orden con runAll', async () => {
    const q = createMemoryQueue({ autoRun: false })
    const seen: string[] = []
    q.register('whatsapp-reply', async (d) => {
      seen.push(String(d.n))
    })
    await q.send('whatsapp-reply', { n: 1 }, { singletonKey: 'k' })
    await q.send('whatsapp-reply', { n: 2 }, { singletonKey: 'k' })
    await q.send('whatsapp-reply', { n: 3 }, { singletonKey: 'otra' })
    expect(await q.runAll()).toBe(2)
    expect(seen).toEqual(['1', '3'])
  })
})
