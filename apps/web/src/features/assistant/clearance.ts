/*
 * Barras de acción pegadas al fondo (guardar formulario, "cambios sin guardar"…) y la burbuja
 * del asistente comparten la esquina inferior derecha. Cada barra se registra con
 * `ref={assistantClearanceRef}` y la burbuja (con su ventana y los toasts) sube lo que mide la
 * barra mientras esté fija o pegada (`position: fixed | sticky`), visible, pegada al fondo de la
 * pantalla y bajo la burbuja (una barra `sticky` aún no pegada o un `fixed` atrapado en un
 * ancestro con `transform` no la suben). Se recalcula al cambiar tamaño y al desplazarse.
 * Sin re-render: se publica como la variable CSS `--assistant-lift` en <html>.
 */

const GAP = 12
/** Franja derecha que ocupa la burbuja (24 px de margen + 56 px + holgura). */
const FAB_ZONE = 96

const elements = new Set<HTMLElement>()
let observer: ResizeObserver | null = null
let frame = 0

function liftOf(el: HTMLElement): number {
  if (!el.isConnected) return 0
  const style = window.getComputedStyle(el)
  if (style.position !== 'fixed' && style.position !== 'sticky') return 0
  if (style.display === 'none' || style.visibility === 'hidden') return 0
  const rect = el.getBoundingClientRect()
  if (rect.height === 0 || rect.right < window.innerWidth - FAB_ZONE) return 0
  const parsed = Number.parseFloat(style.bottom)
  const bottom = Number.isFinite(parsed) ? parsed : 0
  // Solo si de verdad está pegada al fondo de la pantalla (margen de 2 px por redondeos).
  const viewport = window.innerHeight
  if (rect.top >= viewport || rect.bottom < viewport - bottom - 2) return 0
  return Math.ceil(rect.height + bottom + GAP)
}

function publish() {
  let lift = 0
  for (const el of elements) lift = Math.max(lift, liftOf(el))
  const root = document.documentElement
  if (lift > 0) root.style.setProperty('--assistant-lift', `${lift}px`)
  else root.style.removeProperty('--assistant-lift')
}

/** Recalcula en el siguiente cuadro (scroll y resize llegan muchas veces por cuadro). */
function schedule() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    publish()
  })
}

/**
 * Ref de callback (React 19, con limpieza): `<div ref={assistantClearanceRef} className="sticky
 * bottom-0 …">`. Sin hooks: sirve igual en componentes de motion o de la UI.
 */
export function assistantClearanceRef(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return undefined
  if (elements.size === 0) {
    window.addEventListener('resize', schedule)
    // El scroll de `#app-scroll` no burbujea: se escucha en captura.
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    // Durante la entrada de página (`.page-enter`, animación de `transform`) un `fixed` queda
    // atrapado en el contenedor animado: al terminar la animación se vuelve a medir.
    window.addEventListener('animationend', schedule, { capture: true })
  }
  elements.add(el)
  if (!observer && typeof ResizeObserver === 'function') observer = new ResizeObserver(schedule)
  observer?.observe(el)
  publish()
  return () => {
    elements.delete(el)
    observer?.unobserve(el)
    if (elements.size === 0) {
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('animationend', schedule, { capture: true })
    }
    publish()
  }
}
