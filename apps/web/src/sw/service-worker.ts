/*
 * Service Worker propio, sin dependencias (~2 KB). Se compila como `/sw.js` en el build
 * (build-plugins/service-worker.ts inyecta la lista de precache y la versión del despliegue) y
 * solo se registra en producción (src/lib/service-worker.ts). Reglas: ./strategy.ts.
 *
 * Actualización: cada despliegue cambia la versión → el navegador instala el SW nuevo, que toma
 * el control enseguida (skipWaiting + clients.claim) y borra el shell viejo. El HTML va siempre
 * por red, así que la siguiente navegación ya es la versión nueva; si una pestaña vieja pide un
 * chunk que ya no existe, la app recarga (`vite:preloadError`).
 */
import {
  ASSET_MAX_ENTRIES,
  cacheNames,
  isCacheableAsset,
  obsoleteCaches,
  routeOf,
} from './strategy'

// Tipos mínimos del ámbito del SW (el proyecto compila con la lib DOM, no la de workers).
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request
  preloadResponse: Promise<Response | undefined>
  respondWith(response: Promise<Response>): void
}
interface SwScope {
  location: Location
  registration: { navigationPreload?: { enable(): Promise<void> } }
  clients: { claim(): Promise<void> }
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate', fn: (e: ExtendableEventLike) => void): void
  addEventListener(type: 'fetch', fn: (e: FetchEventLike) => void): void
}

const sw = self as unknown as SwScope
// Reemplazados en el build (build-plugins/service-worker.ts).
const VERSION = '__SW_VERSION__'
const PRECACHE = '__SW_PRECACHE__' as unknown as string[]

const names = cacheNames(VERSION)
const origin = sw.location.origin
const SHELL_PATHS = new Set(PRECACHE.filter((p) => !p.startsWith('/assets/')))

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(names.shell)
      // `no-cache`: nunca copiar al precache algo viejo de la caché HTTP.
      await shell.addAll([...SHELL_PATHS].map((p) => new Request(p, { cache: 'no-cache' })))
      const assets = await caches.open(names.assets)
      await assets.addAll(PRECACHE.filter((p) => p.startsWith('/assets/')))
      await sw.skipWaiting()
    })(),
  )
})

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await Promise.all(obsoleteCaches(await caches.keys(), VERSION).map((n) => caches.delete(n)))
      await sw.registration.navigationPreload?.enable().catch(() => {})
      await sw.clients.claim()
    })(),
  )
})

/** Recorta una caché a sus últimas `max` entradas (orden de inserción = más viejas primero). */
async function trim(cache: Cache, max: number) {
  const keys = await cache.keys()
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)))
}

async function navigate(event: FetchEventLike): Promise<Response> {
  try {
    const preloaded = await event.preloadResponse
    return preloaded ?? (await fetch(event.request))
  } catch {
    const offline = await caches.match('/index.html', { cacheName: names.shell })
    return offline ?? Response.error()
  }
}

async function cacheFirstAsset(request: Request): Promise<Response> {
  const cache = await caches.open(names.assets)
  const hit = await cache.match(request)
  if (hit) return hit
  const res = await fetch(request)
  if (isCacheableAsset(res)) {
    await cache.put(request, res.clone())
    void trim(cache, ASSET_MAX_ENTRIES)
  }
  return res
}

async function shellFile(request: Request): Promise<Response> {
  const hit = await caches.match(new URL(request.url).pathname, { cacheName: names.shell })
  return hit ?? fetch(request)
}

sw.addEventListener('fetch', (event) => {
  const req = event.request
  const route = routeOf(
    { method: req.method, url: req.url, mode: req.mode, range: req.headers.get('range') },
    origin,
    SHELL_PATHS,
  )
  if (route === 'network') return
  if (route === 'navigate') event.respondWith(navigate(event))
  else if (route === 'asset') event.respondWith(cacheFirstAsset(req))
  else event.respondWith(shellFile(req))
})
