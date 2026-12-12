import { useSyncExternalStore } from 'react'
import {
  type CatalogSearch,
  catalogQueryString,
  hasSearchFilters,
  isListingMode,
  mergeCatalogSearch,
  validateCatalogSearch,
} from '@/features/public-catalog/search'

/*
 * Filtros del portal ↔ query string SIN router (entrada pública). Fuente única: la URL.
 * `useUrlCatalogSearch` usa `useSyncExternalStore`: al HIDRATAR devuelve el estado con el que se
 * pre-renderizó la página (sin filtros) y justo después el de la URL real, así una isla nunca
 * difiere del HTML del build aunque la página se abra con `?q=…`.
 * Los cambios usan `history.replaceState` (como `navigate({ replace: true })` del panel): los
 * filtros no llenan el historial.
 */

const listeners = new Set<() => void>()
const PRERENDERED: CatalogSearch = Object.freeze({})

/** Valor de la query como lo escribe el router del panel (JSON para números y textos ambiguos). */
function parseValue(raw: string): unknown {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  return raw
}

export function parseCatalogQuery(search: string): CatalogSearch {
  const params = new URLSearchParams(search)
  const raw: Record<string, unknown> = {}
  for (const [k, v] of params) raw[k] = parseValue(v)
  return validateCatalogSearch(raw)
}

let cachedKey: string | null = null
let cached: CatalogSearch = PRERENDERED

function read(): CatalogSearch {
  const key = window.location.search
  if (key !== cachedKey) {
    cachedKey = key
    cached = parseCatalogQuery(key)
  }
  return cached
}

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

/** ¿Hay búsqueda o filtros? (orden, vista y página no cuentan): el inicio curado se oculta. */
export const hasCatalogFilters = hasSearchFilters

/** Atributo de <html> que `theme-init.js` pone antes del primer pintado si llegan filtros. */
export const FILTERED_ATTR = 'data-portal-filtered'
/** Ídem con página 2+ o vista Mapa (solo oculta el inicio curado). */
export const LISTING_ATTR = 'data-portal-listing'

/** ¿Se oculta el inicio curado? (filtros, página 2+ o vista Mapa). */
export const hasListingFocus = isListingMode

/** Filtros actuales (URL) para las islas del portal y el catálogo. */
export function useUrlCatalogSearch(): CatalogSearch {
  return useSyncExternalStore(subscribe, read, () => PRERENDERED)
}

/** Aplica un cambio parcial (`null` = quitar todo) sin recargar ni sumar al historial. */
export function setUrlCatalogSearch(patch: Partial<CatalogSearch> | null) {
  const next = patch === null ? {} : mergeCatalogSearch(read(), patch)
  const url = `${window.location.pathname}${catalogQueryString(next)}${window.location.hash}`
  window.history.replaceState(window.history.state, '', url)
  document.documentElement.toggleAttribute(FILTERED_ATTR, hasCatalogFilters(next))
  document.documentElement.toggleAttribute(
    LISTING_ATTR,
    isListingMode(next) && !hasCatalogFilters(next),
  )
  emit()
}
