// Arranque diferido de las páginas PRE-RENDERIZADAS y de los documentos de `/p/*`.
// El HTML ya llega pintado: la app se ejecuta cuando la página terminó de cargar (foto LCP y
// fuentes) Y YA SE PINTÓ el primer cuadro. Solo con `load` no basta: con red rápida `load`
// llega antes del primer pintado y React se evaluaba antes de él (la LCP quedaba detrás de todo
// el JS: "retraso de renderizado" de 1,6 s en Lighthouse móvil). Los módulos de la entrada y de
// la página (`data-preload`) se piden en ese momento y en paralelo (`modulepreload`): si viajaban
// antes, Lighthouse los contaba en el camino de la LCP.
// Archivo externo: la CSP (script-src 'self') no permite scripts en línea.
const el = document.querySelector('script[data-entry]')
const entry = el?.getAttribute('data-entry')
if (entry) {
  let started = false
  const start = () => {
    if (started) return
    started = true
    const preload = (el.getAttribute('data-preload') ?? '').split(' ').filter(Boolean)
    for (const href of [entry, ...preload]) {
      const link = document.createElement('link')
      link.rel = 'modulepreload'
      link.crossOrigin = ''
      link.href = href
      document.head.append(link)
    }
    import(entry)
  }
  // Espera al primer pintado PRESENTADO (entrada `first-contentful-paint`, que llega cuando el
  // cuadro ya está en pantalla; dos `requestAnimationFrame` no bastan: el cuadro puede tardar en
  // presentarse) y a `load`. Sin soporte o sin cuadros (pestaña oculta): respaldo por tiempo.
  let loaded = document.readyState === 'complete'
  let painted = (performance.getEntriesByName?.('first-contentful-paint') ?? []).length > 0
  const maybeStart = () => {
    if (loaded && painted) setTimeout(start, 0)
  }
  if (!painted && typeof PerformanceObserver === 'function') {
    try {
      new PerformanceObserver((list, obs) => {
        if (list.getEntriesByName('first-contentful-paint').length === 0) return
        obs.disconnect()
        painted = true
        maybeStart()
      }).observe({ type: 'paint', buffered: true })
    } catch {
      painted = true
    }
  } else {
    painted = true
  }
  if (!loaded) {
    window.addEventListener(
      'load',
      () => {
        loaded = true
        maybeStart()
        setTimeout(start, 3000)
      },
      { once: true },
    )
  } else setTimeout(start, 3000)
  maybeStart()
  // Interacción antes de que arranque la app: el primer toque o tecla la arranca ya, y el
  // control pulsado dentro de una isla se guarda (`__inmoEarlyPress`) para que la isla repita la
  // pulsación al hidratarse (src/public-app/replay.ts). Sin esto ese clic se perdía.
  const wake = () => start()
  document.addEventListener('pointerdown', wake, { capture: true, passive: true, once: true })
  document.addEventListener('keydown', wake, { capture: true, once: true })
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target instanceof Element ? e.target.closest('[data-island] *') : null
      if (target) window.__inmoEarlyPress = target
    },
    true,
  )
}
