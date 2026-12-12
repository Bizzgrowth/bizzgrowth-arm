import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTtlCache } from '../../src/lib/ttl-cache'

describe('createTtlCache (caché corta del dashboard y del portal)', () => {
  afterEach(() => vi.useRealTimers())

  it('reutiliza el valor dentro del TTL y lo recarga al vencer', async () => {
    vi.useFakeTimers()
    const cache = createTtlCache<{ n: number }>()
    let calls = 0
    const load = async () => ({ n: ++calls })
    expect(await cache.get('t1', 30_000, load)).toEqual({ n: 1 })
    expect(await cache.get('t1', 30_000, load)).toEqual({ n: 1 })
    vi.advanceTimersByTime(30_001)
    expect(await cache.get('t1', 30_000, load)).toEqual({ n: 2 })
  })

  it('separa por clave (tenant) y con TTL 0 no guarda nada', async () => {
    const cache = createTtlCache<string>()
    expect(await cache.get('a', 10_000, async () => 'A')).toBe('A')
    expect(await cache.get('b', 10_000, async () => 'B')).toBe('B')
    let calls = 0
    await cache.get('c', 0, async () => String(++calls))
    await cache.get('c', 0, async () => String(++calls))
    expect(calls).toBe(2)
  })

  it('entrega copias: modificar la respuesta (p. ej. enmascarar) no altera lo guardado', async () => {
    const cache = createTtlCache<{ phone: string }>()
    const first = await cache.get('t', 10_000, async () => ({ phone: '+573001112233' }))
    first.phone = '+57••••••33'
    const second = await cache.get('t', 10_000, async () => ({ phone: 'otro' }))
    expect(second.phone).toBe('+573001112233')
  })

  it('no crece sin límite: descarta las entradas más antiguas', async () => {
    const cache = createTtlCache<number>(2)
    let calls = 0
    const load = async () => ++calls
    await cache.get('a', 10_000, load)
    await cache.get('b', 10_000, load)
    await cache.get('c', 10_000, load)
    await cache.get('a', 10_000, load) // 'a' se descartó: recarga
    expect(calls).toBe(4)
  })

  it('Peticiones simultáneas de la misma clave comparten UNA carga (sin estampida)', async () => {
    const cache = createTtlCache<{ n: number }>()
    let calls = 0
    let release: () => void = () => {}
    const slow = () =>
      new Promise<{ n: number }>((resolve) => {
        calls++
        release = () => resolve({ n: calls })
      })
    const pending = Array.from({ length: 20 }, () => cache.get('portal', 10_000, slow))
    release()
    const results = await Promise.all(pending)
    expect(calls).toBe(1)
    expect(results.every((r) => r.n === 1)).toBe(true)
    // Cada una recibe su copia.
    expect(results[0]).not.toBe(results[1])
  })

  it('Si la carga compartida falla, todas reciben el error y la siguiente reintenta', async () => {
    const cache = createTtlCache<number>()
    let calls = 0
    const failing = async () => {
      calls++
      throw new Error('base caída')
    }
    const all = await Promise.allSettled([
      cache.get('k', 10_000, failing),
      cache.get('k', 10_000, failing),
    ])
    expect(all.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(calls).toBe(1)
    expect(await cache.get('k', 10_000, async () => 7)).toBe(7)
  })

  it('stale-while-revalidate: al vencer entrega lo anterior y recarga una sola vez aparte', async () => {
    vi.useFakeTimers()
    const cache = createTtlCache<number>()
    let calls = 0
    let release: () => void = () => {}
    const slow = () =>
      new Promise<number>((resolve) => {
        calls++
        const n = calls
        release = () => resolve(n)
      })
    const first = cache.get('k', 1_000, slow, { staleWhileRevalidate: true })
    release()
    expect(await first).toBe(1)
    vi.advanceTimersByTime(1_001)
    // Vencido: responde al instante con el valor viejo y lanza UNA recarga.
    expect(await cache.get('k', 1_000, slow, { staleWhileRevalidate: true })).toBe(1)
    expect(await cache.get('k', 1_000, slow, { staleWhileRevalidate: true })).toBe(1)
    expect(calls).toBe(2)
    release()
    await vi.waitFor(async () => {
      expect(await cache.get('k', 1_000, slow, { staleWhileRevalidate: true })).toBe(2)
    })
  })

  it('maxStaleMs acota la edad de lo viejo; pasada, espera la carga nueva', async () => {
    vi.useFakeTimers()
    const cache = createTtlCache<number>()
    let calls = 0
    const load = async () => ++calls
    const opts = { staleWhileRevalidate: true, maxStaleMs: 1_000 }
    expect(await cache.get('k', 1_000, load, opts)).toBe(1)
    vi.advanceTimersByTime(1_500)
    // Dentro de TTL + maxStale: lo viejo al instante (y una recarga aparte).
    expect(await cache.get('k', 1_000, load, opts)).toBe(1)
    await vi.waitFor(() => expect(calls).toBe(2))
    vi.advanceTimersByTime(5_000)
    // Más viejo que TTL + maxStale: nunca se entrega; se espera la carga.
    expect(await cache.get('k', 1_000, load, opts)).toBe(3)
  })
})
