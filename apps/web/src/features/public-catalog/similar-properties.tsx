import type { PublicProperty, PublicSimilar } from '@inmobiliaria/contracts'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { PortalCard } from '@/features/portal/portal-card'
import { PortalCardSkeleton } from '@/features/portal/portal-skeletons'
import { api } from '@/lib/api-client'
import { queryKeys } from '@/lib/query-keys'
import { STALE_TIMES } from '@/lib/stale-times'
import { cn } from '@/lib/utils'

/*
 * "Inmuebles similares", chunk diferido de la ficha: `GET …/properties/:id/similar` (hasta 6
 * de la MISMA inmobiliaria, ya ordenados por parecido en la API) con la tarjeta del portal. Móvil:
 * carrusel con imán (tarjetas al 80 %, sin desbordar la página); 640–1023: 2 columnas; ≥ 1024: 3.
 */

const SHELL = 'mx-auto w-full max-w-[100rem] px-4 sm:px-6 lg:px-10'
const LIST =
  '-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-x-6 sm:gap-y-10 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3'
const ITEM = 'w-[80%] shrink-0 snap-start sm:w-auto'

export const similarPropertiesQuery = (slug: string, id: string) =>
  queryOptions({
    queryKey: [...queryKeys.publicCatalog.property(slug, id), 'similar'] as const,
    queryFn: ({ signal }) =>
      api.get(
        `/public/catalog/${encodeURIComponent(slug)}/properties/${encodeURIComponent(id)}/similar`,
        { signal },
      ) as Promise<PublicSimilar>,
    staleTime: STALE_TIMES.publicCatalog,
    // Contenido secundario: si falla no se reintenta ni se muestra error (la sección no aparece).
    retry: false,
  })

/** Catálogo de la inmobiliaria con los filtros que admite su URL (operación, tipo y ciudad). */
export function catalogHrefFor(
  slug: string,
  p: Pick<PublicProperty, 'operationType' | 'isForSale' | 'isForRent' | 'propertyType' | 'city'>,
) {
  const sale = p.isForSale || p.operationType === 'sale'
  const rent = p.isForRent || p.operationType === 'rent'
  const params = new URLSearchParams()
  // En venta y arriendo a la vez: sin filtro de operación (los dos sirven).
  if (sale !== rent) params.set('operationType', sale ? 'sale' : 'rent')
  params.set('propertyType', p.propertyType)
  if (p.city.trim()) params.set('city', p.city.trim())
  return `/p/${encodeURIComponent(slug)}?${params.toString()}`
}

function Heading({ name }: { name?: string }) {
  return (
    <div className="grid gap-1">
      <h2 id="similares" className="font-medium font-serif text-2xl sm:text-3xl">
        Inmuebles similares
      </h2>
      {name && (
        <p className="text-muted-foreground">Más opciones de {name} parecidas a este inmueble.</p>
      )}
    </div>
  )
}

function SimilarSkeleton() {
  return (
    <div className={cn(SHELL, 'grid gap-6 pb-16 lg:pb-24')} aria-busy="true">
      <Skeleton className="h-9 w-64 max-w-full" />
      <ul className={cn(LIST, 'overflow-hidden')} aria-hidden="true">
        {Array.from({ length: 3 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: marcadores estáticos
          <PortalCardSkeleton key={i} className={ITEM} />
        ))}
      </ul>
    </div>
  )
}

export function SimilarProperties({ slug, property }: { slug: string; property: PublicProperty }) {
  const query = useQuery(similarPropertiesQuery(slug, property.id))
  if (query.isPending) return <SimilarSkeleton />
  const items = query.data?.items ?? []
  if (items.length === 0) return null
  return (
    <section aria-labelledby="similares" className={cn(SHELL, 'grid gap-6 pb-16 lg:pb-24')}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <Heading name={items[0]?.tenant.name} />
        <a
          href={catalogHrefFor(slug, property)}
          className="-mx-1 inline-flex h-10 items-center gap-1.5 rounded-lg px-1 font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          Ver todos
          <span className="sr-only"> los inmuebles parecidos</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </a>
      </div>
      <ul className={LIST} aria-label="Inmuebles similares">
        {items.map((p) => (
          <PortalCard key={p.id} property={p} inCarousel className={ITEM} />
        ))}
      </ul>
    </section>
  )
}
