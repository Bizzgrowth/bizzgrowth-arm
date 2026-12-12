import { useEffect } from 'react'
import { HeroSearch } from '@/features/portal/portal-hero'
import { syncPortalTitle } from '../page-title'
import { setUrlCatalogSearch, useUrlCatalogSearch } from '../search-store'

/**
 * Isla `portal-search`: buscador del hero (la URL es el estado; el título sigue a los filtros sin
 * pisar el que generó el servidor para la página con la que se llegó).
 */
export default function PortalSearchIsland() {
  const search = useUrlCatalogSearch()
  // biome-ignore lint/correctness/useExhaustiveDependencies: se sincroniza con cada cambio de filtros (la función lee la URL).
  useEffect(() => {
    syncPortalTitle()
  }, [search])
  return <HeroSearch search={search} onSearchChange={setUrlCatalogSearch} />
}
