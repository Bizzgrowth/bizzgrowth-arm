import { useQuery } from '@tanstack/react-query'
import { useDeferredValue } from 'react'
import { portalHighlightsQuery } from '@/features/portal/api'
import type { HighlightsSectionProps } from '@/features/portal/portal-highlights'
import { hasListingFocus, setUrlCatalogSearch, useUrlCatalogSearch } from '../search-store'

/**
 * Datos del inicio curado para sus islas. El primer render (al hidratar) es SIEMPRE el del HTML
 * del build (esqueletos) aunque la caché ya tenga los datos, y los datos se pintan en una
 * transición (`useDeferredValue`): la llegada no bloquea el hilo principal (TBT en móviles).
 * `null` = hay filtros, página 2+ o vista Mapa (el inicio curado no se muestra).
 */
export function useHighlightsSection(): HighlightsSectionProps | null {
  const search = useUrlCatalogSearch()
  const query = useQuery(portalHighlightsQuery())
  const data = useDeferredValue(query.data ?? null, null)
  if (hasListingFocus(search)) return null
  return {
    data: data ?? undefined,
    pending: data === null && !query.isError,
    onSearchChange: setUrlCatalogSearch,
  }
}
