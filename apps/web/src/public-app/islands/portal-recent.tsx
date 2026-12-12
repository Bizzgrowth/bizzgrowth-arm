import { RecentSection } from '@/features/portal/portal-highlights'
import { useHighlightsSection } from './use-highlights'

/** Isla `portal-recent`: "Recién publicados" (se hidrata al acercarse a la pantalla). */
export default function PortalRecentIsland() {
  const props = useHighlightsSection()
  return props ? <RecentSection {...props} /> : null
}
