import type { PropertyListItem } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { Archive, Bath, BedDouble, Car, Eye, Images, MapPin, Ruler, Star } from 'lucide-react'
import { m } from 'motion/react'
import { memo } from 'react'
import { CardPhotoCycler } from '@/components/shared/photo-cycle/card-photo-cycler'
import { ActionContextMenu, ActionDropdownMenu } from '@/components/ui/action-menu'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { IMAGE_SIZES } from '@/lib/responsive-image'
import { listItem } from '@/motion/presets'
import { displayPrice, propertyCompleteness } from '../completeness'
import { formatArea, formatCOP } from '../format'
import { coverImageOf } from '../media'
import { usePropertyActions } from '../use-property-actions'
import { ModerationBadge, ModerationCardHint } from './moderation-notice'
import { CompletenessRing, CoverImage, operationLabel, PropertyStatusBadge } from './property-bits'
import { PropertyMenuButton } from './property-menu-button'

/**
 * Tarjeta de propiedad: elevación al pasar el ratón, zoom de la foto, fotos que pasan solas
 * (ratón/foco; en táctil deslizar y reproducción automática) y "press" al tocar.
 * Acciones: «⋯» arriba a la derecha y clic derecho / pulsación larga con el MISMO menú
 * (`usePropertyActions`, igual que «Más» en la ficha).
 * Memoizada: solo se vuelve a pintar si cambian sus datos (el ciclo vive en su hijo).
 */
export const PropertyCard = memo(function PropertyCard({
  property: p,
  index = 0,
}: {
  property: PropertyListItem
  index?: number
}) {
  const price = displayPrice(p)
  const completeness = propertyCompleteness(p)
  const cover = coverImageOf(p)
  const { entries, dialog } = usePropertyActions(p, { surface: 'list' })
  return (
    <>
      <ActionContextMenu entries={entries}>
        <m.article
          data-photo-card=""
          layout="position"
          variants={listItem}
          initial="hidden"
          animate="visible"
          exit="exit"
          transition={{ delay: Math.min(index, 8) * 0.03 }}
          className="group relative flex touch-pan-y touch-pinch-zoom flex-col overflow-hidden rounded-2xl border bg-card shadow-sm transition-[translate,box-shadow,border-color] duration-300 ease-(--ease-out-expo) focus-within:border-ring/40 data-[state=open]:border-ring/40 hover:-translate-y-1 hover:border-ring/30 hover:shadow-lg active:scale-[0.99] motion-reduce:hover:translate-y-0"
        >
          <div className="relative">
            <CoverImage
              image={cover}
              sizes={IMAGE_SIZES.card}
              alt={p.title}
              eager={index < 3}
              priority={index === 0}
              className="aspect-[4/3]"
              imgClassName="group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
            />
            <CardPhotoCycler
              cover={cover}
              photos={p.galleryThumbs}
              sizes={IMAGE_SIZES.card}
              className="peer"
            />
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
              <div className="flex flex-wrap gap-1.5">
                <Badge className="border-white/20 bg-black/55 text-white backdrop-blur-sm">
                  {operationLabel(p)}
                </Badge>
                {p.isFeatured && (
                  // Sobre la foto: el texto oscuro también en modo oscuro (con `dark:text-gold` del
                  // variant quedaba dorado sobre dorado, ilegible).
                  <Badge
                    variant="gold"
                    className="bg-gold text-gold-foreground shadow-sm dark:text-gold-foreground"
                  >
                    <Star className="fill-current" />
                    Destacada
                  </Badge>
                )}
                {/* Estado y moderación a la izquierda (la esquina derecha es del «⋯»). Fondo
                    opaco también en oscuro: el translúcido del variant no se leía sobre la foto. */}
                {p.status !== 'active' && (
                  <PropertyStatusBadge
                    status={p.status}
                    className="bg-card/95 shadow-sm dark:bg-card/95"
                  />
                )}
                <ModerationBadge
                  moderation={p.moderation}
                  className="bg-card/95 shadow-sm dark:bg-card/95"
                />
              </div>
              <ActionDropdownMenu
                entries={entries}
                trigger={<PropertyMenuButton propertyTitle={p.title} overlay />}
              />
            </div>
            {p.images.length > 1 && (
              <span className="pointer-events-none absolute right-3 bottom-3 inline-flex transition-opacity duration-300 peer-data-engaged:opacity-0 items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 font-medium text-[0.7rem] text-white backdrop-blur-sm">
                <Images className="size-3" aria-hidden="true" />
                {p.images.length}
              </span>
            )}
          </div>
          <div className="@container flex flex-1 flex-col gap-2.5 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-bold font-display text-lg tabular-nums tracking-tight">
                {price.value ? formatCOP(price.value) : 'Precio a convenir'}
                {price.suffix && (
                  <span className="font-medium font-sans text-muted-foreground text-xs">
                    {' '}
                    {price.suffix}
                  </span>
                )}
              </p>
              <span className="text-muted-foreground text-xs">
                {PROPERTY_TYPE_LABELS[p.propertyType]}
              </span>
            </div>
            <h2 className="line-clamp-2 font-semibold text-sm leading-snug">
              <Link
                to="/properties/$id"
                params={{ id: p.id }}
                className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/40"
              >
                {p.title}
              </Link>
            </h2>
            <p className="flex items-center gap-1 truncate text-muted-foreground text-xs">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{[p.zone, p.city].filter(Boolean).join(', ')}</span>
            </p>
            <ModerationCardHint moderation={p.moderation} />
            {/* Con parqueaderos y depósitos la fila crece; en tarjetas angostas (2 columnas a
            640 px) se aprieta el espacio y, si aun así no cabe, baja de línea (nunca se desborda). */}
            <ul
              className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-2 border-t pt-3 text-muted-foreground text-xs @[18.5rem]:gap-x-3"
              aria-label="Características"
            >
              {(p.bedrooms ?? 0) > 0 && (
                <li className="inline-flex items-center gap-1" title="Habitaciones">
                  <BedDouble className="size-3.5" aria-hidden="true" />
                  {p.bedrooms}
                  <span className="sr-only">habitaciones</span>
                </li>
              )}
              {(p.bathrooms ?? 0) > 0 && (
                <li className="inline-flex items-center gap-1" title="Baños">
                  <Bath className="size-3.5" aria-hidden="true" />
                  {p.bathrooms?.toLocaleString('es-CO')}
                  <span className="sr-only">baños</span>
                </li>
              )}
              {(p.parkingSpots ?? 0) > 0 && (
                <li className="inline-flex items-center gap-1" title="Parqueaderos">
                  <Car className="size-3.5" aria-hidden="true" />
                  {p.parkingSpots}
                  <span className="sr-only">
                    {p.parkingSpots === 1 ? 'parqueadero' : 'parqueaderos'}
                  </span>
                </li>
              )}
              {p.storageRooms > 0 && (
                <li className="inline-flex items-center gap-1" title="Depósitos">
                  <Archive className="size-3.5" aria-hidden="true" />
                  {p.storageRooms}
                  <span className="sr-only">{p.storageRooms === 1 ? 'depósito' : 'depósitos'}</span>
                </li>
              )}
              {p.totalArea && (
                <li className="inline-flex items-center gap-1" title="Área total">
                  <Ruler className="size-3.5" aria-hidden="true" />
                  {formatArea(p.totalArea)}
                </li>
              )}
              {/* En la tarjeta más angosta las vistas se ocultan (están en la ficha) y el anillo
              de completitud toma el margen automático para seguir a la derecha. */}
              <li
                className="ml-auto hidden items-center gap-1 @[16rem]:inline-flex"
                title="Visitas a la ficha en el portal"
              >
                <Eye className="size-3.5" aria-hidden="true" />
                {p.viewCount}
                <span className="sr-only">visitas en el portal</span>
              </li>
              <li className="relative z-10 ml-auto @[16rem]:ml-0">
                <CompletenessRing result={completeness} size={26} />
              </li>
            </ul>
          </div>
        </m.article>
      </ActionContextMenu>
      {dialog}
    </>
  )
})

export function PropertyCardSkeleton() {
  return (
    <div
      className="flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm"
      aria-hidden="true"
    >
      <Skeleton className="aspect-[4/3] rounded-none" />
      <div className="grid gap-2.5 p-4">
        <div className="flex justify-between">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="h-3.5 w-16" />
        </div>
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-3.5 w-1/2" />
        <div className="mt-1 flex gap-3 border-t pt-3">
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-10" />
          <Skeleton className="h-4 w-14" />
          <Skeleton className="ml-auto size-[26px] rounded-full" />
        </div>
      </div>
    </div>
  )
}
