/*
 * Reproducción automática discreta en pantallas táctiles: cuando el usuario deja de hacer
 * scroll (700 ms), la tarjeta más centrada con ≥ 60 % visible empieza a pasar fotos. UNA sola a la
 * vez en toda la página; al volver a hacer scroll (en la ventana o en cualquier contenedor, p. ej.
 * `#app-scroll` del panel o un carrusel) o al salir de pantalla vuelve a la portada. Un solo
 * IntersectionObserver y un solo oyente de scroll para todas las tarjetas.
 */

export const PHOTO_AUTOPLAY = {
  /** Quietud de scroll antes de elegir tarjeta. */
  idleMs: 700,
  /** Fracción visible mínima. */
  minRatio: 0.6,
} as const

export interface AutoplayEntry {
  el: Element
  /** Empieza a pasar fotos; false si no puede (p. ej. el usuario la está deslizando). */
  start: () => boolean
  /** Vuelve a la portada (con fundido). */
  stop: () => void
  /** Salió de pantalla: sin animación. */
  hidden: () => void
}

interface Tracked extends AutoplayEntry {
  ratio: number
}

const entries = new Map<Element, Tracked>()
let observer: IntersectionObserver | null = null
let current: Tracked | null = null
let idle: ReturnType<typeof setTimeout> | null = null

/** ¿Hay que hacer reproducción automática en este dispositivo? (táctil, sin ahorro de datos). */
export function autoplayAllowed(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (typeof IntersectionObserver === 'undefined') return false
  if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches) return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return connection?.saveData !== true
}

function stopCurrent() {
  current?.stop()
  current = null
}

/** La más centrada en la pantalla entre las que se ven lo suficiente. */
function pick() {
  idle = null
  const mid = window.innerHeight / 2
  const candidates = [...entries.values()]
    .filter((e) => e.ratio >= PHOTO_AUTOPLAY.minRatio)
    .map((e) => {
      const r = e.el.getBoundingClientRect()
      return { e, distance: Math.abs(r.top + r.height / 2 - mid) }
    })
    .sort((a, b) => a.distance - b.distance)
  for (const { e } of candidates) {
    if (e === current) return
    if (e.start()) {
      stopCurrent()
      current = e
      return
    }
  }
}

function schedule() {
  if (idle) clearTimeout(idle)
  idle = setTimeout(pick, PHOTO_AUTOPLAY.idleMs)
}

function onScroll() {
  stopCurrent()
  schedule()
}

function onIntersect(list: IntersectionObserverEntry[]) {
  for (const i of list) {
    const e = entries.get(i.target)
    if (!e) continue
    e.ratio = i.isIntersecting ? i.intersectionRatio : 0
    if (e === current && e.ratio < PHOTO_AUTOPLAY.minRatio) stopCurrent()
    if (e.ratio === 0 && e !== current) e.hidden()
  }
  // Sin scroll (carga inicial, "Ver más"): también se elige tras la quietud.
  if (!current) schedule()
}

/** Registra una tarjeta; devuelve la función para darla de baja (al desmontar). */
export function registerAutoplay(entry: AutoplayEntry): () => void {
  if (!observer) {
    observer = new IntersectionObserver(onIntersect, { threshold: [0, PHOTO_AUTOPLAY.minRatio, 1] })
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  }
  const tracked: Tracked = { ...entry, ratio: 0 }
  entries.set(entry.el, tracked)
  observer.observe(entry.el)
  return () => {
    if (entries.get(entry.el) !== tracked) return
    entries.delete(entry.el)
    observer?.unobserve(entry.el)
    if (current === tracked) current = null
    if (entries.size === 0) {
      observer?.disconnect()
      observer = null
      document.removeEventListener('scroll', onScroll, { capture: true })
      if (idle) clearTimeout(idle)
      idle = null
    }
  }
}

/** El usuario tocó una tarjeta: deja de contar como la reproducción automática en curso. */
export function releaseAutoplay(el: Element) {
  if (current?.el === el) current = null
}
