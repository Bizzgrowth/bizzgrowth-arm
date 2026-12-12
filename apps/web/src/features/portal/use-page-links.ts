import { useEffect } from 'react'

/*
 * Cada página del listado es enlazable e indexable. El documento trae su canonical (el HTML
 * pre-renderizado de `/` o el que inyecta la API en `/p/:slug`); aquí se le suma `?page=N` y se
 * publican `rel="prev"` / `rel="next"`. Solo SIN filtros: una búsqueda filtrada conserva el
 * canonical del listado completo (no se indexan combinaciones de filtros). Sin canonical en el
 * documento (desarrollo) no se toca nada.
 */

const BASE_ATTR = 'data-canonical-base'
const MARK = 'data-portal-page-link'

/** `https://sitio/` + `?page=N` (la 1 sin la clave). */
export function pageUrl(base: string, page: number) {
  return page > 1 ? `${base}?page=${page}` : base
}

function setRel(rel: 'prev' | 'next', href: string | null) {
  let link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"][${MARK}]`)
  if (!href) {
    link?.remove()
    return
  }
  if (!link) {
    link = document.createElement('link')
    link.rel = rel
    link.setAttribute(MARK, '')
    document.head.append(link)
  }
  link.href = href
}

export function usePageLinks(page: number, totalPages: number | undefined, filtered: boolean) {
  useEffect(() => {
    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    if (!canonical || totalPages === undefined) return
    const base = canonical.getAttribute(BASE_ATTR) ?? canonical.href.split('?')[0] ?? canonical.href
    canonical.setAttribute(BASE_ATTR, base)
    const current = filtered ? 1 : Math.min(page, Math.max(totalPages, 1))
    canonical.href = pageUrl(base, current)
    setRel('prev', !filtered && current > 1 ? pageUrl(base, current - 1) : null)
    setRel('next', !filtered && current < totalPages ? pageUrl(base, current + 1) : null)
  }, [page, totalPages, filtered])
}
