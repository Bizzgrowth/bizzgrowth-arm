import { describe, expect, it, vi } from 'vitest'
import { createLogger } from '../../../src/lib/logger'
import {
  changedUrls,
  createIndexNow,
  INDEXNOW_ENDPOINT,
  INDEXNOW_MAX_ATTEMPTS,
  indexNowActive,
  snapshotOf,
} from '../../../src/modules/robots/indexnow'
import type { CatalogEntry, InventoryItem } from '../../../src/modules/robots/inventory'

/*
 * IndexNow simulado (sin red). Detecta lo publicado, editado y retirado comparando el
 * inventario público, avisa solo URL públicas, reintenta lo que falla y nunca se activa sin
 * clave, sin interruptor o en localhost.
 */

const BASE = 'https://arm.example.com'
const KEY = 'a'.repeat(32)
const logger = createLogger({ LOG_LEVEL: 'silent', NODE_ENV: 'test' })

const prop = (id: string, at: number): InventoryItem => ({
  id,
  title: `Inmueble ${id}`,
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: true,
  isForRent: false,
  city: 'Ciudad A',
  zone: null,
  price: 1,
  currency: 'COP',
  area: 50,
  images: [],
  updatedAt: new Date(at),
})
const catalog = (...props: InventoryItem[]): CatalogEntry[] => [
  { slug: 'inmo', name: 'Inmo', properties: props },
]
const url = (id: string) => `${BASE}/p/inmo/propiedades/${id}`

function fakeFetch(status = 200) {
  const calls: { url: string; body: Record<string, unknown> }[] = []
  const fn = vi.fn(async (u: string, init: RequestInit) => {
    calls.push({ url: u, body: JSON.parse(String(init.body)) })
    return new Response(null, { status })
  })
  return { fn, calls }
}

describe('IndexNow', () => {
  it('solo activo con clave, interruptor y dominio https público', () => {
    const env = { INDEXNOW_KEY: KEY, INDEXNOW_ENABLED: true, PUBLIC_APP_URL: BASE }
    expect(indexNowActive(env)).toBe(true)
    expect(indexNowActive({ ...env, INDEXNOW_ENABLED: false })).toBe(false)
    expect(indexNowActive({ ...env, INDEXNOW_KEY: undefined })).toBe(false)
    expect(indexNowActive({ ...env, PUBLIC_APP_URL: 'http://localhost:5180' })).toBe(false)
    expect(indexNowActive({ ...env, PUBLIC_APP_URL: 'https://localhost' })).toBe(false)
  })

  it('foto y diferencias: nuevo, editado y retirado (con su catálogo y el inicio)', () => {
    const a = snapshotOf(BASE, catalog(prop('1', 1000), prop('2', 2000)))
    const b = snapshotOf(BASE, catalog(prop('1', 5000), prop('3', 3000)))
    expect([...a.keys()]).toContain(`${BASE}/`)
    expect(changedUrls(a, b).sort()).toEqual(
      [`${BASE}/`, `${BASE}/p/inmo`, url('1'), url('2'), url('3')].sort(),
    )
    expect(changedUrls(b, b)).toEqual([])
  })

  it('al arrancar solo avisa lo reciente; después, solo lo cambiado (cuerpo del protocolo)', async () => {
    const now = Date.UTC(2026, 10, 30, 12)
    const { fn, calls } = fakeFetch(200)
    const n = createIndexNow({ base: BASE, key: KEY, logger, fetch: fn, now: () => now })
    const old = now - 24 * 3600_000
    const first = await n.tick(catalog(prop('1', old), prop('2', now - 60_000)))
    expect(first).toMatchObject({ status: 200, pending: 0 })
    expect(calls[0]?.url).toBe(INDEXNOW_ENDPOINT)
    expect(calls[0]?.body).toEqual({
      host: 'arm.example.com',
      key: KEY,
      keyLocation: `${BASE}/${KEY}.txt`,
      urlList: expect.arrayContaining([url('2'), `${BASE}/`, `${BASE}/p/inmo`]),
    })
    expect(calls[0]?.body.urlList).not.toContain(url('1'))
    // Sin cambios: no se llama.
    expect(await n.tick(catalog(prop('1', old), prop('2', now - 60_000)))).toEqual({
      sent: 0,
      pending: 0,
    })
    expect(fn).toHaveBeenCalledTimes(1)
    // Retirado el 1: se avisa su URL (Bing la vuelve a leer y ve el 404).
    await n.tick(catalog(prop('2', now - 60_000)))
    expect(calls[1]?.body.urlList).toEqual(expect.arrayContaining([url('1')]))
    // Solo URL públicas: nada de ids de tenant, correos ni teléfonos.
    expect(JSON.stringify(calls)).not.toMatch(/@|\+57|tenant/)
  })

  it('reintenta lo que falla (429/5xx/red) hasta el máximo; 422 no se reintenta', async () => {
    let status = 503
    const fn = vi.fn(async () => new Response(null, { status }))
    const n = createIndexNow({ base: BASE, key: KEY, logger, fetch: fn, now: () => 10_000 })
    const r1 = await n.tick(catalog(prop('1', 9_000)))
    expect(r1.sent).toBe(0)
    expect(r1.pending).toBeGreaterThan(0)
    for (let i = 1; i < INDEXNOW_MAX_ATTEMPTS; i++) await n.tick(catalog(prop('1', 9_000)))
    expect(n.pendingUrls()).toEqual([])
    status = 422
    await n.tick(catalog(prop('1', 9_500)))
    expect(n.pendingUrls()).toEqual([])
    const failing = vi.fn(async () => {
      throw new Error('red caída')
    })
    const n2 = createIndexNow({ base: BASE, key: KEY, logger, fetch: failing, now: () => 10_000 })
    expect((await n2.tick(catalog(prop('1', 9_000)))).pending).toBeGreaterThan(0)
  })
})
