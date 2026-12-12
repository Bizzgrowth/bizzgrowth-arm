import { describe, expect, it } from 'vitest'
import {
  cacheNames,
  isCacheableAsset,
  obsoleteCaches,
  routeOf,
  type SwRequestInfo,
} from '../../src/sw/strategy'

const ORIGIN = 'https://inmobiliaria.test'
const SHELL = new Set(['/index.html', '/theme-init.js', '/favicon.svg'])
const req = (path: string, extra: Partial<SwRequestInfo> = {}): SwRequestInfo => ({
  method: 'GET',
  url: path.startsWith('http') ? path : `${ORIGIN}${path}`,
  mode: 'cors',
  range: null,
  ...extra,
})
const res = (status: number, headers: Record<string, string>, type = 'basic') => ({
  status,
  type,
  headers: new Headers(headers),
})

describe('routeOf (qué hace el Service Worker con cada petición)', () => {
  it('nunca toca la API, auth, SEO, otros orígenes ni métodos distintos de GET', () => {
    expect(routeOf(req('/api/v1/properties'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/api/auth/get-session'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/auth/me'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/seo/robots.txt'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('https://tiles.openfreemap.org/x.pbf'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/media/seed/a.webp', { method: 'POST' }), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/api/v1/x', { mode: 'navigate' }), ORIGIN, SHELL)).toBe('network')
  })

  it('documentos: red primero; assets: caché primero; shell del precache', () => {
    expect(routeOf(req('/dashboard', { mode: 'navigate' }), ORIGIN, SHELL)).toBe('navigate')
    expect(routeOf(req('/p/andina', { mode: 'navigate' }), ORIGIN, SHELL)).toBe('navigate')
    expect(routeOf(req('/assets/index-abc.js'), ORIGIN, SHELL)).toBe('asset')
    expect(routeOf(req('/theme-init.js'), ORIGIN, SHELL)).toBe('shell')
    expect(routeOf(req('/img/hero.webp'), ORIGIN, SHELL)).toBe('network')
  })

  it('fotos y videos de /media: siempre a la red (el navegador puede cancelarlas)', () => {
    expect(routeOf(req('/media/t/properties/m/thumb.webp'), ORIGIN, SHELL)).toBe('network')
    expect(routeOf(req('/media/t/properties/m/image-640.webp'), ORIGIN, SHELL)).toBe('network')
  })

  it('URLs firmadas (con query) y peticiones con Range de video: a la red', () => {
    expect(routeOf(req('/media/t/escalations/x.png?exp=1&sig=a'), ORIGIN, SHELL)).toBe('network')
    expect(
      routeOf(req('/media/t/properties/m/video.mp4', { range: 'bytes=0-' }), ORIGIN, SHELL),
    ).toBe('network')
  })
})

describe('qué se guarda', () => {
  it('assets: nunca un 404 ni un HTML de reserva', () => {
    expect(isCacheableAsset(res(200, { 'content-type': 'text/javascript' }))).toBe(true)
    expect(isCacheableAsset(res(404, { 'cache-control': 'no-store' }))).toBe(false)
    expect(isCacheableAsset(res(200, { 'content-type': 'text/html; charset=utf-8' }))).toBe(false)
  })
})

describe('versiones', () => {
  it('al activar una versión se borran los shells viejos y la caché de fotos de antes de', () => {
    const now = cacheNames('v2')
    expect(
      obsoleteCaches(
        ['inmo-shell-v1', now.shell, now.assets, 'inmo-media-v1', 'inmo-raro', 'ajena'],
        'v2',
      ),
    ).toEqual(['inmo-shell-v1', 'inmo-media-v1', 'inmo-raro'])
  })
})
