import { PORTAL_RESULTS_TITLE, PortalResults } from '@/features/portal/portal-results'
import { MotionProvider } from '@/motion/motion-provider'
import { setUrlCatalogSearch, useUrlCatalogSearch } from '../search-store'

/** Isla `portal-results`: barra de filtros + todos los inmuebles (se hidrata al acercarse). */
export default function PortalResultsIsland() {
  const search = useUrlCatalogSearch()
  return (
    <MotionProvider>
      <PortalResults
        search={search}
        onSearchChange={setUrlCatalogSearch}
        title={PORTAL_RESULTS_TITLE}
      />
    </MotionProvider>
  )
}
