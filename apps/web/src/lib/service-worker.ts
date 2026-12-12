/**
 * Registro del Service Worker (`/sw.js`, src/sw/service-worker.ts) — solo en producción.
 *  - `updateViaCache: 'none'`: el navegador siempre pide sw.js a la red para ver si hay versión
 *    nueva (Caddy además lo sirve `no-cache`). Al volver a la pestaña tras un rato se comprueba
 *    otra vez (una sesión abierta varios días también se entera de un despliegue).
 *  - Si un chunk diferido ya no existe (pestaña abierta durante un despliegue), Vite emite
 *    `vite:preloadError`: se recarga UNA vez para tomar la versión nueva.
 *  - En desarrollo se desregistra cualquier `/sw.js` que hubiera quedado de una vista previa
 *    (el de MSW, `mockServiceWorker.js`, no se toca).
 */
const CHECK_EVERY_MS = 30 * 60 * 1000
const RELOAD_KEY = 'inmo:chunk-reload-at'

export function setupServiceWorker(prod: boolean = import.meta.env.PROD) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  if (!prod) {
    void container.getRegistrations().then((regs) => {
      for (const r of regs) {
        if (r.active?.scriptURL.endsWith('/sw.js')) void r.unregister()
      }
    })
    return
  }

  window.addEventListener('vite:preloadError', (event) => {
    let last = 0
    try {
      last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    } catch {
      // Sin sessionStorage: se recarga igual (como mucho una vez por error).
    }
    if (Date.now() - last < 10_000) return
    event.preventDefault()
    window.location.reload()
  })

  const register = () => {
    container
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        let checkedAt = Date.now()
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' || Date.now() - checkedAt < CHECK_EVERY_MS) {
            return
          }
          checkedAt = Date.now()
          void reg.update().catch(() => {})
        })
      })
      .catch(() => {
        // Sin SW la app funciona igual (solo pierde la caché propia).
      })
  }
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}
