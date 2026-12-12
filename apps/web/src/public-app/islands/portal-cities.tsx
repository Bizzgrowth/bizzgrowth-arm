import { useQuery } from '@tanstack/react-query'
import { portalHighlightsQuery } from '@/features/portal/api'
import { HeroCities } from '@/features/portal/portal-hero'
import { setUrlCatalogSearch } from '../search-store'
import { useHydrated } from '../use-hydrated'

/** Isla `portal-cities`: ciudades con conteo bajo el buscador (pide el inicio curado). */
export default function PortalCitiesIsland() {
  const hydrated = useHydrated()
  const highlights = useQuery(portalHighlightsQuery())
  const cities = (hydrated && highlights.data?.cities) || []
  return <HeroCities cities={cities} onSearchChange={setUrlCatalogSearch} />
}
