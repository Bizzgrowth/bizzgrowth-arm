import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { type CatalogSearch, isListingMode } from '@/features/public-catalog/search'
import { RecentlyViewedSection } from '@/features/saved/recently-viewed'
import { Island } from '@/public-app/static-render'
import { portalHighlightsQuery } from './api'
import { PortalFooter, PortalHeader } from './portal-chrome'
import { HeroCities, HeroSearch, PortalHero } from './portal-hero'
import { HIGHLIGHTS_WRAPPER, PortalHighlightsSections } from './portal-highlights'
import { PORTAL_RESULTS_TITLE, PortalResults } from './portal-results'
import { portalTitle } from './seo'

export { PortalFooter, PortalHeader } from './portal-chrome'

/**
 * Composición del portal (`/`, patrón de portales como Airbnb):
 * hero con buscador → (sin filtros) ciudades, destacados y recientes → todos los inmuebles.
 * Las partes interactivas llegan como ranuras: completas en el panel (SPA) o como islas en el
 * HTML estático de la entrada pública.
 */
function PortalLayout({
  search,
  cities,
  highlights,
  results,
}: {
  search: ReactNode
  cities: ReactNode
  highlights: ReactNode
  results: ReactNode
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#propiedades"
        className="sr-only z-[60] rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Saltar a los inmuebles
      </a>
      <main className="flex-1">
        <PortalHero
          search={search}
          cities={cities}
          header={<PortalHeader overlay page="inmuebles" />}
        />
        {highlights}
        {results}
      </main>
      <PortalFooter />
    </div>
  )
}

/**
 * `/` en el panel (SPA, con el router): el mismo portal pintado completo con React. Es el respaldo
 * cuando la página no llega pre-renderizada (p. ej. navegación interna desde el panel).
 */
export function PortalPage({
  search,
  onSearchChange,
}: {
  search: CatalogSearch
  onSearchChange: (patch: Partial<CatalogSearch> | null) => void
}) {
  const highlights = useQuery(portalHighlightsQuery())
  const filtered = isListingMode(search)
  useEffect(() => {
    document.title = portalTitle(search)
  }, [search])
  return (
    <PortalLayout
      search={<HeroSearch search={search} onSearchChange={onSearchChange} />}
      cities={<HeroCities cities={highlights.data?.cities ?? []} onSearchChange={onSearchChange} />}
      highlights={
        !filtered && (
          <PortalHighlightsSections
            data={highlights.data}
            pending={highlights.isPending}
            onSearchChange={onSearchChange}
            afterCities={<RecentlyViewedSection />}
          />
        )
      }
      results={
        <PortalResults
          search={search}
          onSearchChange={onSearchChange}
          title={PORTAL_RESULTS_TITLE}
        />
      }
    />
  )
}

/**
 * `/` ESTÁTICO (entrada pública): cabecera, hero con su foto LCP, textos y pie son HTML sin
 * JS; el buscador, las ciudades, el inicio curado y el listado son islas (ver `public-app`).
 */
export function PortalStaticPage() {
  return (
    <PortalLayout
      search={<Island name="portal-search" />}
      cities={<Island name="portal-cities" />}
      highlights={
        <div data-portal-highlights="" className={HIGHLIGHTS_WRAPPER}>
          <Island name="portal-city-tiles" />
          <Island name="recently-viewed" />
          <Island name="portal-featured" />
          <Island name="portal-recent" />
        </div>
      }
      results={<Island name="portal-results" />}
    />
  )
}
