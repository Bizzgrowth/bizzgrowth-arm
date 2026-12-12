import { type RefObject, useEffect, useRef } from 'react'

/*
 * VOLVER de una ficha deja el listado donde estaba. Las fichas son otro documento
 * (`<a href>`); si el navegador no conserva la página en su caché de ida y vuelta (bfcache), al
 * volver el listado se pinta de nuevo y el desplazamiento nativo se pierde (los datos llegan
 * después). Al abrir una ficha se guarda qué tarjeta se abrió y a qué altura de la pantalla
 * estaba; al volver (navegación «atrás/adelante», misma URL) se lleva esa tarjeta al mismo sitio y
 * se le devuelve el foco. Solo en `sessionStorage` de esta pestaña; sin él, no pasa nada.
 */

const KEY = 'inmo-listing-scroll'

interface Saved {
  url: string
  id: string | null
  /** Distancia de la tarjeta al borde superior de la pantalla (px). */
  top: number
  /** Respaldo: desplazamiento de la página. */
  y: number
}

const here = () => `${window.location.pathname}${window.location.search}`

function save(entry: Saved) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(entry))
  } catch {
    // Sin almacenamiento (modo privado estricto): no se recuerda la posición.
  }
}

function take(): Saved | null {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    if (!raw) return null
    window.sessionStorage.removeItem(KEY)
    const v = JSON.parse(raw) as Partial<Saved>
    return typeof v.url === 'string' && typeof v.y === 'number'
      ? { url: v.url, id: typeof v.id === 'string' ? v.id : null, top: Number(v.top) || 0, y: v.y }
      : null
  } catch {
    return null
  }
}

/** ¿Se llegó a esta página con «atrás» o «adelante»? */
function isBackForward() {
  const nav = performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined
  return nav?.type === 'back_forward'
}

/**
 * Recuerda la tarjeta abierta (clic en un enlace a una ficha dentro de `root`) y, cuando `ready`
 * (el listado ya pintado), la restaura una sola vez si se volvió atrás a la misma URL.
 */
export function useListingScrollMemory(root: RefObject<HTMLElement | null>, ready: boolean) {
  const restored = useRef(false)

  useEffect(() => {
    const el = root.current
    if (!el) return
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href*="/propiedades/"]')
      if (!link || !el.contains(link)) return
      const card = link.closest<HTMLElement>('[data-card-id]')
      save({
        url: here(),
        id: card?.dataset.cardId ?? null,
        top: (card ?? link).getBoundingClientRect().top,
        y: window.scrollY,
      })
    }
    el.addEventListener('click', onClick, true)
    return () => el.removeEventListener('click', onClick, true)
  }, [root])

  useEffect(() => {
    if (!ready || restored.current) return
    restored.current = true
    if (!isBackForward()) return
    const saved = take()
    if (!saved || saved.url !== here()) return
    requestAnimationFrame(() => {
      const card = saved.id
        ? root.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(saved.id)}"]`)
        : null
      if (card) {
        window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - saved.top })
        card.querySelector<HTMLElement>('a[href*="/propiedades/"]')?.focus({ preventScroll: true })
      } else {
        window.scrollTo({ top: saved.y })
      }
    })
  }, [ready, root])
}
