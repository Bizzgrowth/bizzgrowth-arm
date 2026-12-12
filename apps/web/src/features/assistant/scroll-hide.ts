/*
 * Móvil: al bajar leyendo una página la burbuja del asistente se aparta (no tapa tarjetas ni
 * enlaces de la esquina, ni el último botón al llegar al final) y vuelve en cuanto se sube un
 * poco. Igual que
 * `data-assistant-typing`, se publica en <html data-assistant-scroll="down"> y el CSS decide
 * (solo en pantallas angostas y con el chat cerrado). Sin re-render.
 */

/** Desplazamiento mínimo (px) para cambiar de estado: ignora el temblor del dedo. */
const THRESHOLD = 12
/** Cerca del principio la burbuja siempre se ve. */
const TOP_ZONE = 80

export function watchScrollDirection(root: HTMLElement = document.documentElement): () => void {
  const last = new WeakMap<EventTarget, number>()
  const hide = () => {
    root.dataset.assistantScroll = 'down'
  }
  const show = () => {
    delete root.dataset.assistantScroll
  }

  const onScroll = (e: Event) => {
    const target = e.target
    const el =
      target === document || target === window
        ? document.scrollingElement
        : target instanceof Element
          ? target
          : null
    // Solo los contenedores grandes (la página o el área principal), no listas internas.
    if (!el || !target || el.clientHeight < window.innerHeight * 0.5) return
    const top = el.scrollTop
    // Un contenedor visto por primera vez empezó arriba (un solo salto largo también cuenta).
    const prev = last.get(target) ?? 0
    const delta = top - prev
    if (Math.abs(delta) < THRESHOLD) return
    last.set(target, top)
    if (delta > 0 && top > TOP_ZONE) hide()
    else show()
  }

  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  return () => {
    document.removeEventListener('scroll', onScroll, { capture: true })
    show()
  }
}
