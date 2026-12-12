import { useQuery } from '@tanstack/react-query'
import { Skeleton } from '@/components/ui/skeleton'
import { publicTenantQuery } from './api'
import { CatalogPage } from './catalog-page'
import type { CatalogSearch } from './search'

/** Esqueleto del hero del catálogo mientras llega la inmobiliaria (mismo alto: sin CLS). */
export function CatalogHeroSkeleton() {
  return (
    // min-h-dvh: el pie no aparece y luego salta al llegar el catálogo (CLS).
    <div className="min-h-dvh bg-[oklch(0.2_0.045_262)]" aria-busy="true">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 pt-20 pb-24 sm:px-6 lg:px-8">
        <Skeleton className="h-6 w-40 bg-white/10" />
        <Skeleton className="h-14 w-full max-w-2xl bg-white/10" />
        <Skeleton className="h-6 w-full max-w-lg bg-white/10" />
        <Skeleton className="h-15 w-full max-w-2xl rounded-2xl bg-white/10" />
      </div>
    </div>
  )
}

/**
 * `/p/:slug`: catálogo de una inmobiliaria (mismo listado del portal con la inmobiliaria fija).
 * Lo usan la ruta del panel (SPA) y la entrada pública (filtros en la URL en ambos casos).
 */
export function PublicCatalogView({
  slug,
  search,
  onSearchChange,
}: {
  slug: string
  search: CatalogSearch
  onSearchChange: (patch: Partial<CatalogSearch> | null) => void
}) {
  const tenant = useQuery(publicTenantQuery(slug))
  // El layout muestra el 404; aquí solo el esqueleto del hero.
  if (!tenant.data) return <CatalogHeroSkeleton />
  return (
    <CatalogPage slug={slug} tenant={tenant.data} search={search} onSearchChange={onSearchChange} />
  )
}
