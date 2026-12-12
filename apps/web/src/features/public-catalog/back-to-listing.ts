import type { MouseEvent } from 'react'

/** Listado del portal (una sola marca; el catálogo `/p/:slug` ya no es el destino). */
export const LISTING_HREF = '/#propiedades'

/**
 * «Volver a los inmuebles» de la ficha. Si se llegó desde el listado del sitio (portal o
 * catálogo), vuelve ATRÁS en el historial: el listado reaparece con sus filtros, su página y la
 * misma tarjeta a la vista (ver `use-listing-scroll.ts`). Si se entró directo a la ficha (enlace
 * compartido, buscador), el enlace normal lleva al listado del portal.
 */
export function backToListing(e: MouseEvent<HTMLAnchorElement>) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
  let from: URL | null = null
  try {
    from = document.referrer ? new URL(document.referrer) : null
  } catch {
    from = null
  }
  const listing =
    from !== null &&
    from.origin === window.location.origin &&
    (from.pathname === '/' || /^\/p\/[^/]+\/?$/.test(from.pathname))
  if (listing && window.history.length > 1) {
    e.preventDefault()
    window.history.back()
  }
}
