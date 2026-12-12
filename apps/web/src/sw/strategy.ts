/**
 * Reglas del Service Worker (sin dependencias, probadas en `strategy.test.ts`). Qué hace con cada
 * petición del MISMO origen:
 *  - `navigate` (documentos HTML): red primero; sin red, el index.html guardado (la SPA arranca).
 *  - `shell`: archivos sin hash del precache (theme-init.js, favicon, manifest), versionados con
 *    cada despliegue.
 *  - `asset`: `/assets/*` (nombre con hash, inmutable): caché primero.
 *  - `network`: todo lo demás, sin tocar (`/api/*`, `/auth/*`, `/media/*`, URLs firmadas,
 *    peticiones con Range de video, métodos distintos de GET, otros orígenes…).
 *
 * `/media/*` NO pasa por el SW: ya sale `public, max-age=31536000, immutable`, así que la
 * caché HTTP del navegador la guarda igual; y si el SW la atiende, el navegador ya no puede
 * cancelar la descarga de una foto que la página soltó (el visor las suelta al pasar de foto).
 * La caché `inmo-media-v1` de versiones anteriores se borra al activar.
 */
export type SwRoute = 'navigate' | 'shell' | 'asset' | 'network'

export interface SwRequestInfo {
  method: string
  url: string
  mode: string
  /** Cabecera Range (los videos piden rangos: los atiende la caché HTTP del navegador). */
  range: string | null
}

export const ASSET_MAX_ENTRIES = 400

const NEVER_PREFIXES = ['/api/', '/auth/', '/seo/', '/media/']

export function routeOf(req: SwRequestInfo, origin: string, shell: ReadonlySet<string>): SwRoute {
  if (req.method !== 'GET') return 'network'
  let url: URL
  try {
    url = new URL(req.url)
  } catch {
    return 'network'
  }
  if (url.origin !== origin) return 'network'
  const path = url.pathname
  if (NEVER_PREFIXES.some((p) => path.startsWith(p))) return 'network'
  if (req.mode === 'navigate') return 'navigate'
  // Con query o con Range: siempre a la red.
  if (url.search || req.range) return 'network'
  if (path.startsWith('/assets/')) return 'asset'
  if (shell.has(path)) return 'shell'
  return 'network'
}

/** ¿Se puede guardar este asset con hash? (nunca un 404 ni un HTML de reserva). */
export function isCacheableAsset(res: {
  status: number
  type: string
  headers: { get(name: string): string | null }
}): boolean {
  if (res.status !== 200 || res.type !== 'basic') return false
  const cc = (res.headers.get('cache-control') ?? '').toLowerCase()
  if (cc.includes('no-store')) return false
  return !(res.headers.get('content-type') ?? '').includes('text/html')
}

/** Nombres de las cachés de una versión (shell versionado; assets sobrevive). */
export function cacheNames(version: string) {
  return { shell: `inmo-shell-${version}`, assets: 'inmo-assets-v1' }
}

/**
 * Cachés a borrar al activar una versión nueva: shells viejos y nombres desconocidos `inmo-`
 * (entre ellos `inmo-media-v1`, que ya no se usa).
 */
export function obsoleteCaches(existing: readonly string[], version: string): string[] {
  const keep = new Set(Object.values(cacheNames(version)))
  return existing.filter((n) => n.startsWith('inmo-') && !keep.has(n))
}
