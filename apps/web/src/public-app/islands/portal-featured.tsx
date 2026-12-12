import { FeaturedSection } from '@/features/portal/portal-highlights'
import { useHighlightsSection } from './use-highlights'

/** Isla `portal-featured`: "Destacados" (se hidrata al acercarse a la pantalla). */
export default function PortalFeaturedIsland() {
  const props = useHighlightsSection()
  return props ? <FeaturedSection {...props} /> : null
}
