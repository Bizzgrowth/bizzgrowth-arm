import type { PortalCity, PortalHighlights, PortalListItem } from '@inmobiliaria/contracts'
import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import type { CatalogSearch } from '@/features/public-catalog/search'
import { IMAGE_SIZES, srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'
import { PortalCard } from './portal-card'
import { scrollToResults } from './portal-hero'
import { PortalCardSkeleton } from './portal-skeletons'

type OnSearch = (patch: Partial<CatalogSearch>) => void

const SHELL = 'mx-auto w-full max-w-[100rem] px-4 sm:px-6 lg:px-10'

function SectionHead({
  id,
  title,
  note,
  action,
}: {
  id: string
  title: string
  note?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="grid gap-1">
        <h2
          id={id}
          className="font-medium font-serif text-3xl leading-tight tracking-tight sm:text-4xl"
        >
          {title}
        </h2>
        {note && <p className="text-muted-foreground">{note}</p>}
      </div>
      {action}
    </div>
  )
}

function CityTile({
  city,
  onSearchChange,
  priority,
}: {
  city: PortalCity
  onSearchChange: OnSearch
  priority: boolean
}) {
  const srcSet = srcSetOf(city.coverVariants)
  return (
    <li className="min-w-0">
      {/* Enlace real a la búsqueda por ciudad (lo siguen los buscadores; el clic no recarga). */}
      <a
        href={`/?${new URLSearchParams({ city: city.city })}`}
        onClick={(e) => {
          e.preventDefault()
          onSearchChange({ city: city.city, zone: undefined })
          scrollToResults()
        }}
        className="group relative block aspect-[4/5] w-full overflow-hidden rounded-2xl bg-muted text-left text-white outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:aspect-[16/10] lg:aspect-[16/9]"
      >
        {city.cover && (
          <img
            src={city.cover}
            srcSet={srcSet}
            sizes={srcSet ? IMAGE_SIZES.portalCity : undefined}
            alt=""
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            className="absolute inset-0 size-full object-cover transition-transform duration-[900ms] ease-(--ease-out-expo) group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        )}
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_top,rgb(8_12_22/0.78),rgb(8_12_22/0.1)_55%,transparent)]"
        />
        <span className="absolute inset-x-0 bottom-0 grid gap-0.5 p-4 sm:p-6">
          <span className="truncate font-medium font-serif text-[1.6rem] leading-tight sm:text-4xl">
            {city.city}
          </span>
          <span className="text-sm text-white/80 tabular-nums">
            {city.count} {city.count === 1 ? 'inmueble' : 'inmuebles'}
          </span>
        </span>
      </a>
    </li>
  )
}

/** Fila curada: carrusel con imán en móvil (sin desbordar la página), rejilla desde 640 px. */
function Row({ items }: { items: PortalListItem[] }) {
  return (
    <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-x-6 sm:gap-y-10 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-3 2xl:grid-cols-4">
      {items.slice(0, 4).map((p, i) => (
        <PortalCard
          key={p.id}
          property={p}
          inCarousel
          className={cn(
            'w-[80%] shrink-0 snap-start sm:w-auto',
            // 3 columnas (1024–1535): la cuarta no queda sola en otra fila.
            i === 3 && 'lg:max-2xl:hidden',
          )}
        />
      ))}
    </ul>
  )
}

function RowSkeleton() {
  return (
    <ul
      className="-mx-4 flex gap-4 overflow-hidden px-4 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-x-6 sm:px-0 lg:grid-cols-3 2xl:grid-cols-4"
      aria-hidden="true"
    >
      {Array.from({ length: 4 }, (_, i) => (
        <PortalCardSkeleton
          // biome-ignore lint/suspicious/noArrayIndexKey: marcadores estáticos
          key={i}
          className={cn('w-[80%] shrink-0 sm:w-auto', i === 3 && 'lg:max-2xl:hidden')}
        />
      ))}
    </ul>
  )
}

/** Props de cada sección del inicio curado. */
export interface HighlightsSectionProps {
  data: PortalHighlights | undefined
  pending: boolean
  onSearchChange: OnSearch
}

/**
 * Las secciones fuera de pantalla no se maquetan ni se pintan hasta acercarse (`content-visibility`,
 *): con tres fuentes que llegan después del primer pintado, cada cambio de fuente volvía a
 * maquetar TODO el documento (tareas largas en móviles). `auto` recuerda el alto real ya pintado.
 */
export const OFFSCREEN = '[content-visibility:auto] [contain-intrinsic-size:auto_42rem]'

/** "Explora por ciudad": foto real y conteo (solo si hay más de una ciudad). */
export function CitiesSection({ data, pending, onSearchChange }: HighlightsSectionProps) {
  const cities = data?.cities ?? []
  if (!pending && cities.length <= 1) return null
  return (
    // Sin `content-visibility`: texto blanco sobre foto (el contraste se mide sobre lo pintado).
    <section aria-labelledby="ciudades" className={cn(SHELL, 'grid gap-6')}>
      <SectionHead id="ciudades" title="Explora por ciudad" />
      {pending ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-6" aria-hidden="true">
          <Skeleton className="aspect-[4/5] rounded-2xl sm:aspect-[16/10] lg:aspect-[16/9]" />
          <Skeleton className="aspect-[4/5] rounded-2xl sm:aspect-[16/10] lg:aspect-[16/9]" />
        </div>
      ) : (
        <ul
          className={cn(
            'grid grid-cols-2 gap-3 sm:gap-4 lg:gap-6',
            cities.length >= 3 && 'lg:grid-cols-3',
            cities.length >= 4 && '2xl:grid-cols-4',
          )}
        >
          {cities.map((c, i) => (
            <CityTile key={c.city} city={c} onSearchChange={onSearchChange} priority={i < 2} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** "Inmuebles destacados": los que cada inmobiliaria marca como destacados. */
export function FeaturedSection({ data, pending }: HighlightsSectionProps) {
  if (!pending && !data?.featured.length) return null
  return (
    <section aria-labelledby="destacados" className={cn(SHELL, OFFSCREEN, 'grid gap-6')}>
      <SectionHead
        id="destacados"
        title="Inmuebles destacados"
        note="Una selección para empezar tu búsqueda."
      />
      {pending ? <RowSkeleton /> : <Row items={data?.featured ?? []} />}
    </section>
  )
}

/** "Recién publicados" con acceso al listado por fecha. */
export function RecentSection({ data, pending, onSearchChange }: HighlightsSectionProps) {
  if (!pending && !data?.recent.length) return null
  return (
    <section aria-labelledby="recientes" className={cn(SHELL, OFFSCREEN, 'grid gap-6')}>
      <SectionHead
        id="recientes"
        title="Recién publicados"
        action={
          <button
            type="button"
            onClick={() => {
              onSearchChange({ sort: 'recent' })
              scrollToResults()
            }}
            className="h-10 rounded-lg px-1 font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            Ver los más recientes
          </button>
        }
      />
      {pending ? <RowSkeleton /> : <Row items={data?.recent ?? []} />}
    </section>
  )
}

/**
 * Contenedor de las secciones del inicio curado (mismo espaciado en el panel y en las islas).
 * `grid-cols-1` (= `minmax(0, 1fr)`): sin él, un carrusel con scroll (p. ej. un carrusel de
 * tarjetas) ensanchaba la columna y la portada se desplazaba de lado en móvil.
 */
export const HIGHLIGHTS_WRAPPER = 'grid grid-cols-1 gap-16 pt-14 sm:gap-20 sm:pt-20'

/**
 * Inicio curado (sin filtros; patrón Airbnb/Compass): ciudades con
 * foto real y conteo, Destacados y Recién publicados. Datos de `GET /public/portal/highlights`.
 * En el HTML estático cada sección es su propia isla.
 */
export function PortalHighlightsSections({
  afterCities,
  ...props
}: HighlightsSectionProps & { afterCities?: ReactNode }) {
  if (!props.pending && !props.data) return null
  return (
    <div className={HIGHLIGHTS_WRAPPER}>
      <CitiesSection {...props} />
      {/* "Vistos recientemente" (lo pone el portal; aquí solo el hueco). */}
      {afterCities}
      <FeaturedSection {...props} />
      <RecentSection {...props} />
    </div>
  )
}
