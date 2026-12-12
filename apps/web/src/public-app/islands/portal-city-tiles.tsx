import { CitiesSection } from '@/features/portal/portal-highlights'
import { useHighlightsSection } from './use-highlights'

/** Isla `portal-city-tiles`: "Explora por ciudad" (se hidrata al acercarse a la pantalla). */
export default function PortalCityTilesIsland() {
  const props = useHighlightsSection()
  return props ? <CitiesSection {...props} /> : null
}
