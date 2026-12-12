import { portalTitle } from '@/features/portal/seo'
import { catalogQueryString } from '@/features/public-catalog/search'
import { parseCatalogQuery } from './search-store'

/*
 * Título y H1 del portal en el navegador. El documento que entrega el servidor (la API, en el
 * inicio y en cada búsqueda indexable) ya trae título, descripción y H1 generados desde el
 * inventario real: al hidratar NO se pisan. Cuando la persona cambia los filtros, el título sigue
 * a los filtros (`portalTitle`, la misma frase que usa la API) y el H1 vuelve al del diseño
 * (`data-ssr-default`, lo deja la API al cambiarlo). Se lee la URL real (no el estado de la
 * hidratación, que empieza sin filtros).
 */

/** Atributo del H1 con su texto original cuando la API lo cambió por el de la búsqueda. */
export const SSR_H1_DEFAULT_ATTR = 'data-ssr-default'

let server: { key: string; title: string } | null = null

const currentKey = () => catalogQueryString(parseCatalogQuery(window.location.search))

export function syncPortalTitle(): void {
  server ??= { key: currentKey(), title: document.title }
  const key = currentKey()
  if (key === server.key) {
    document.title = server.title
    return
  }
  document.title = portalTitle(parseCatalogQuery(window.location.search))
  const h1 = document.getElementById('portal-titulo')
  const original = h1?.getAttribute(SSR_H1_DEFAULT_ATTR)
  if (h1 && original) {
    h1.textContent = original
    h1.removeAttribute(SSR_H1_DEFAULT_ATTR)
  }
}

/** Solo para pruebas: olvida el estado con el que llegó la página. */
export function resetPortalTitleForTests(): void {
  server = null
}
