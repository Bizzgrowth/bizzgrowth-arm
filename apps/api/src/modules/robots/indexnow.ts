import type { AppDeps } from '../../context'
import type { Logger } from '../../lib/logger'
import { type Landing, landingPages } from '../public/seo-landing'
import { allItems, type CatalogEntry, loadPublicCatalogs, propertyPath } from './inventory'

/*
 * IndexNow: avisa a Bing (y a Yandex, Seznam, Naver… que comparten los avisos) de las URL
 * públicas que cambiaron, para que las vuelvan a leer en minutos en vez de días. Google NO usa
 * IndexNow (para Google: sitemap + Search Console).
 *
 * Cómo detecta los cambios: cada 5 minutos (cron de pg-boss, `jobs/index.ts`) compara el
 * inventario PÚBLICO (`loadPublicCatalogs`, lo mismo que el sitemap) con la foto anterior:
 * inmueble nuevo, editado (`updated_at`) o retirado (ya no está), y con ellos el catálogo, el
 * inicio y las búsquedas afectadas. Así cubre TODO lo que cambia un inmueble (panel, API con
 * llave, importaciones, el Empleado IA, la moderación de fotos) sin tocar a quienes lo cambian y
 * sin frenar ninguna petición. El aviso solo lleva URL públicas (nada privado).
 * Reintentos: lo que no se pudo avisar (red, 429, 5xx, 403 mientras Bing valida la clave) queda
 * pendiente para la siguiente vuelta, hasta INDEXNOW_MAX_ATTEMPTS. Al arrancar se toma la foto sin
 * avisar todo (solo lo cambiado en la última media hora: lo que pudo pasar durante el reinicio).
 * Se activa con INDEXNOW_KEY + INDEXNOW_ENABLED=true y un PUBLIC_APP_URL https público.
 */

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
/** Máximo de URL por aviso (protocolo IndexNow). */
export const INDEXNOW_MAX_URLS = 10_000
export const INDEXNOW_MAX_ATTEMPTS = 5
/** Al arrancar: lo cambiado en esta ventana se avisa (pudo cambiar con la API caída). */
export const INDEXNOW_STARTUP_WINDOW_MS = 30 * 60_000

type FetchFn = (url: string, init: RequestInit) => Promise<Response>

/** URL pública → última modificación (ms). */
export function snapshotOf(
  base: string,
  catalogs: readonly CatalogEntry[],
  landings: readonly Landing[] = [],
): Map<string, number> {
  const snap = new Map<string, number>()
  let newest = 0
  for (const c of catalogs) {
    const latest = Math.max(0, ...c.properties.map((p) => p.updatedAt.getTime()))
    newest = Math.max(newest, latest)
    snap.set(`${base}/p/${encodeURIComponent(c.slug)}`, latest)
    for (const p of c.properties)
      snap.set(`${base}${propertyPath(c.slug, p.id)}`, p.updatedAt.getTime())
  }
  for (const l of landings) snap.set(`${base}${l.path}`, l.lastmod.getTime())
  if (newest) snap.set(`${base}/`, newest)
  return snap
}

/** URL nuevas, cambiadas o retiradas entre dos fotos. */
export function changedUrls(prev: Map<string, number>, next: Map<string, number>): string[] {
  const out = new Set<string>()
  for (const [url, at] of next) if (prev.get(url) !== at) out.add(url)
  for (const url of prev.keys()) if (!next.has(url)) out.add(url)
  return [...out]
}

/** ¿Se puede avisar? Clave, interruptor y un dominio público https (nunca localhost). */
export function indexNowActive(env: {
  INDEXNOW_KEY?: string
  INDEXNOW_ENABLED: boolean
  PUBLIC_APP_URL: string
}): boolean {
  if (!env.INDEXNOW_ENABLED || !env.INDEXNOW_KEY) return false
  try {
    const u = new URL(env.PUBLIC_APP_URL)
    return u.protocol === 'https:' && !/^(localhost|127\.|\[::1\])/.test(u.hostname)
  } catch {
    return false
  }
}

export interface IndexNowTick {
  sent: number
  pending: number
  status?: number
}

export function createIndexNow(opts: {
  base: string
  key: string
  logger: Logger
  fetch?: FetchFn
  now?: () => number
  endpoint?: string
}) {
  const base = opts.base.replace(/\/+$/, '')
  const doFetch: FetchFn = opts.fetch ?? ((url, init) => fetch(url, init))
  const now = opts.now ?? Date.now
  let known: Map<string, number> | null = null
  /** URL pendiente → intentos fallidos. */
  const pending = new Map<string, number>()

  const fail = (urls: string[], status: number | undefined) => {
    for (const url of urls) {
      const attempts = (pending.get(url) ?? 0) + 1
      if (attempts >= INDEXNOW_MAX_ATTEMPTS) pending.delete(url)
      else pending.set(url, attempts)
    }
    opts.logger.warn({ status, urls: urls.length }, 'indexnow: aviso no aceptado; se reintentará')
  }

  return {
    pendingUrls: () => [...pending.keys()],
    async tick(
      catalogs: readonly CatalogEntry[],
      landings: readonly Landing[] = [],
    ): Promise<IndexNowTick> {
      const next = snapshotOf(base, catalogs, landings)
      if (known === null) {
        const since = now() - INDEXNOW_STARTUP_WINDOW_MS
        for (const [url, at] of next) if (at >= since && !pending.has(url)) pending.set(url, 0)
      } else {
        for (const url of changedUrls(known, next)) if (!pending.has(url)) pending.set(url, 0)
      }
      known = next
      if (pending.size === 0) return { sent: 0, pending: 0 }
      const urlList = [...pending.keys()].slice(0, INDEXNOW_MAX_URLS)
      let status: number | undefined
      try {
        const res = await doFetch(opts.endpoint ?? INDEXNOW_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            host: new URL(base).host,
            key: opts.key,
            keyLocation: `${base}/${opts.key}.txt`,
            urlList,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        status = res.status
        await res.body?.cancel()
      } catch {
        status = undefined
      }
      if (status === 200 || status === 202) {
        for (const url of urlList) pending.delete(url)
        opts.logger.info({ status, urls: urlList.length }, 'indexnow: aviso enviado')
        return { sent: urlList.length, pending: pending.size, status }
      }
      if (status === 400 || status === 422) {
        // Petición o URL inválidas para ese dominio: reintentar no lo arregla.
        for (const url of urlList) pending.delete(url)
        opts.logger.warn(
          { status, urls: urlList.length },
          'indexnow: aviso rechazado (revisar dominio y clave)',
        )
        return { sent: 0, pending: pending.size, status }
      }
      fail(urlList, status)
      return { sent: 0, pending: pending.size, ...(status ? { status } : {}) }
    },
  }
}

/** Manejador del cron `seo-indexnow` (estado en memoria: una sola API). Apagado = no hace nada. */
export function indexNowJob(deps: Pick<AppDeps, 'dbs' | 'env' | 'storage' | 'logger'>) {
  let notifier: ReturnType<typeof createIndexNow> | undefined
  return async () => {
    const key = deps.env.INDEXNOW_KEY
    if (!key || !indexNowActive(deps.env)) return
    notifier ??= createIndexNow({
      base: deps.env.PUBLIC_APP_URL,
      key,
      logger: deps.logger.child({ module: 'indexnow' }),
    })
    const catalogs = await loadPublicCatalogs(deps)
    await notifier.tick(catalogs, landingPages(allItems(catalogs)))
  }
}
