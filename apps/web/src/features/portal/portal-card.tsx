import type { PortalListItem } from '@inmobiliaria/contracts'
import {
  Bath,
  BedDouble,
  BookmarkCheck,
  ImageOff,
  MessageCircle,
  Phone,
  Ruler,
  Sparkles,
} from 'lucide-react'
import { memo, type ReactNode } from 'react'
import { CardPhotoCycler } from '@/components/shared/photo-cycle/card-photo-cycler'
import {
  contactHref,
  formatArea,
  priceLines,
  propertyWhatsappText,
} from '@/features/public-catalog/format'
import { SaveButton } from '@/features/saved/save-button'
import { savedFromListItem } from '@/features/saved/saved-snapshot'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { IMAGE_SIZES, srcSetOf } from '@/lib/responsive-image'
import { cn } from '@/lib/utils'

export function operationLabel(
  p: Pick<PortalListItem, 'isForSale' | 'isForRent' | 'operationType'>,
) {
  const sale = p.isForSale || p.operationType === 'sale'
  const rent = p.isForRent || p.operationType === 'rent'
  if (sale && rent) return 'Venta y arriendo'
  return rent ? 'Arriendo' : 'Venta'
}

/** Habitaciones, baños y m² (lo único de la ficha técnica que va en la tarjeta). */
export function cardFacts(p: PortalListItem) {
  // Un área construida en 0 no tapa el área total.
  const area = formatArea(p.builtArea || p.totalArea)
  return [
    p.bedrooms !== null &&
      p.bedrooms > 0 && {
        icon: BedDouble,
        label: `${p.bedrooms} hab.`,
        full: `${p.bedrooms} ${p.bedrooms === 1 ? 'habitación' : 'habitaciones'}`,
      },
    p.bathrooms !== null &&
      p.bathrooms > 0 && {
        icon: Bath,
        label: `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}`,
        full: `${p.bathrooms} ${p.bathrooms === 1 ? 'baño' : 'baños'}`,
      },
    area && { icon: Ruler, label: area, full: `${area} de área` },
  ].filter((f): f is { icon: typeof BedDouble; label: string; full: string } => Boolean(f))
}

function CardImage({
  p,
  priority,
  sizes,
  className,
}: {
  p: PortalListItem
  priority: boolean
  sizes: string
  className?: string
}) {
  const srcSet = srcSetOf(p.coverVariants)
  const image = srcSet ? p.images[0] : (p.coverThumbUrl ?? p.images[0])
  const cover = p.coverVariants.at(-1)
  return (
    <div className={cn('relative overflow-hidden bg-muted', className)}>
      {image ? (
        <img
          src={image}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          width={cover?.width ?? 640}
          height={cover?.height ?? 480}
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding={priority ? 'sync' : 'async'}
          className="size-full object-cover transition-transform duration-700 ease-(--ease-out-expo) group-hover:scale-[1.045] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground">
          <ImageOff className="size-7" aria-hidden="true" />
        </div>
      )}
      {image && (
        <CardPhotoCycler cover={{ src: image, srcSet }} photos={p.galleryThumbs} sizes={sizes} />
      )}
    </div>
  )
}

function Price({ p, size }: { p: PortalListItem; size: 'card' | 'row' }) {
  const prices = priceLines(p, p.tenant.showPrices)
  const big =
    size === 'card'
      ? 'font-serif font-semibold text-[1.4rem] leading-tight'
      : 'font-serif font-semibold text-xl leading-tight lg:text-2xl'
  if (prices.hidden) return <p className={big}>Precio a consultar</p>
  const main = prices.sale ?? prices.rent
  return (
    <div className="grid min-w-0 gap-0.5">
      <p className={cn(big, 'whitespace-nowrap tabular-nums')}>
        {main}
        {!prices.sale && prices.rent && (
          <span className="font-normal font-sans text-muted-foreground text-sm"> /mes</span>
        )}
      </p>
      {prices.sale && prices.rent && (
        <p className="truncate text-muted-foreground text-sm tabular-nums">
          o en arriendo {prices.rent}/mes
        </p>
      )}
    </div>
  )
}

function Facts({ p, className }: { p: PortalListItem; className?: string }) {
  const facts = cardFacts(p)
  if (facts.length === 0) return null
  return (
    <ul
      className={cn('flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm', className)}
      aria-label="Características"
    >
      {facts.map((f) => (
        <li key={f.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <f.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {f.label === f.full ? (
            <span>{f.label}</span>
          ) : (
            <>
              <span aria-hidden="true">{f.label}</span>
              <span className="sr-only">{f.full}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Cinta «Reservada» (se ve y se puede guardar, sin solicitudes). */
export function ReservedTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-warning px-2.5 py-1 font-semibold text-[0.72rem] text-warning-foreground shadow-sm',
        className,
      )}
    >
      <BookmarkCheck className="size-3" aria-hidden="true" />
      Reservada
    </span>
  )
}

function Badges({ p }: { p: PortalListItem }) {
  return (
    <div className="pointer-events-none absolute top-3 right-14 left-3 flex flex-wrap gap-1.5">
      {p.reserved && <ReservedTag />}
      <span className="rounded-full bg-white/92 px-2.5 py-1 font-medium text-[0.72rem] text-neutral-900 shadow-sm backdrop-blur">
        {operationLabel(p)}
      </span>
      {p.isFeatured && (
        <span className="inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-1 font-medium text-[0.72rem] text-gold-foreground shadow-sm">
          <Sparkles className="size-3" aria-hidden="true" />
          Destacado
        </span>
      )}
    </div>
  )
}

/**
 * Tarjeta del portal: SOLO lo que hace decidir el clic (patrón Zillow/Airbnb): foto, operación, precio de venta o canon/mes, tipo, barrio
 * y ciudad, habitaciones · baños · m². Lo demás (estrato, administración, parqueaderos,
 * precio/m², inmobiliaria, descripción) está en la ficha. Toda la tarjeta enlaza a la ficha.
 * `layout="row"` = vista Lista (comparar rápido, con contacto directo en escritorio).
 */
export const PortalCard = memo(function PortalCard({
  property: p,
  layout = 'card',
  priority = false,
  className,
  as: Root = 'li',
  posInSet,
  setSize,
  inCarousel = false,
  footer,
  active = false,
  onHover,
}: {
  property: PortalListItem
  layout?: 'card' | 'row'
  priority?: boolean
  className?: string
  /**
   * Dentro de un carrusel horizontal (destacados en móvil): el gesto lateral es del carrusel, así
   * que la foto no se desliza por debajo de 640 px (sí pasa sola).
   */
  inCarousel?: boolean
  /** `div` (con rol `listitem`) dentro de la rejilla virtualizada, donde las filas son `div`. */
  as?: 'li' | 'div'
  /** Posición y total cargado: los lectores de pantalla los anuncian aunque no estén todos pintados. */
  posInSet?: number
  setSize?: number
  /** Acciones bajo los datos (vista Tarjetas; p. ej. "Quitar" en `/guardados`), sobre el enlace. */
  footer?: ReactNode
  /** Vista Mapa: su marcador está resaltado (el cursor está sobre él). */
  active?: boolean
  /** Vista Mapa: el cursor o el foco entran (`id`) o salen (`null`) de la tarjeta. */
  onHover?: (id: string | null) => void
}) {
  const item = {
    role: Root === 'div' ? 'listitem' : undefined,
    'aria-posinset': posInSet,
    'aria-setsize': setSize,
    // Ciclo de fotos: oyentes en la raíz; `pan-y` = deslizar la foto sin romper el scroll.
    'data-photo-card': '',
    // Volver de la ficha a esta tarjeta (use-listing-scroll.ts).
    'data-card-id': p.id,
    ...(onHover && {
      onPointerEnter: () => onHover(p.id),
      onPointerLeave: () => onHover(null),
      onFocus: () => onHover(p.id),
      onBlur: () => onHover(null),
    }),
  }
  const highlight = active && 'ring-2 ring-foreground/70 ring-offset-4 ring-offset-background'
  const swipe = inCarousel ? 'sm:touch-pan-y sm:touch-pinch-zoom' : 'touch-pan-y touch-pinch-zoom'
  const type = PROPERTY_TYPE_LABELS[p.propertyType]
  const location = [p.zone, p.city].filter(Boolean).join(', ')
  // corazón sobre la foto (al lado del enlace, nunca dentro: ver save-button.tsx).
  const save = <SaveButton id={p.id} title={p.title} input={() => savedFromListItem(p)} />
  const link = (
    <a
      href={`/p/${encodeURIComponent(p.tenant.slug)}/propiedades/${encodeURIComponent(p.id)}`}
      className="outline-none after:absolute after:inset-0 after:z-[1] after:rounded-[inherit] after:content-['']"
    >
      {type}
      <span className="sr-only">: {p.title}</span>
    </a>
  )

  if (layout === 'row') {
    return (
      <Root
        {...item}
        className={cn(
          swipe,
          'group relative grid grid-cols-[7.5rem_minmax(0,1fr)] gap-4 rounded-2xl border bg-card p-2.5 transition-[border-color,box-shadow] duration-300 has-[a:focus-visible]:ring-[3px] has-[a:focus-visible]:ring-ring/40 hover:border-ring/40 hover:shadow-md sm:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)_auto] lg:gap-6 lg:p-3',
          highlight,
          className,
        )}
      >
        <div className="relative">
          <CardImage
            p={p}
            priority={priority}
            sizes={IMAGE_SIZES.portalRow}
            className="aspect-square rounded-xl sm:aspect-[4/3]"
          />
          <div className="max-sm:hidden">
            <Badges p={p} />
          </div>
          {p.reserved && (
            <ReservedTag className="pointer-events-none absolute bottom-1.5 left-1.5 px-2 py-0.5 sm:hidden" />
          )}
          {save}
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-1.5 py-1 lg:gap-2">
          <Price p={p} size="row" />
          <h3 className="truncate font-medium text-[0.95rem] sm:text-base">{link}</h3>
          {location && (
            <p className="truncate text-muted-foreground text-sm" title={location}>
              {location}
            </p>
          )}
          <Facts p={p} className="mt-0.5 text-muted-foreground max-sm:gap-x-2.5 max-sm:text-xs" />
          <p className="truncate text-muted-foreground text-xs max-lg:hidden">
            Publicado por {p.tenant.name}
          </p>
        </div>
        {/* La reservada no recibe solicitudes: sin contacto directo desde la lista. */}
        {p.tenant.contactPhone && !p.reserved && (
          <div className="relative z-[2] hidden flex-col justify-center gap-2 pr-2 lg:flex">
            <a
              href={contactHref(
                p.tenant.contactChannel,
                p.tenant.contactPhone,
                propertyWhatsappText(p, p.tenant.whatsappMessage),
              )}
              {...(p.tenant.contactChannel === 'phone'
                ? {}
                : { target: '_blank', rel: 'noopener noreferrer' })}
              className={cn(
                'inline-flex h-10 min-w-36 items-center justify-center gap-2 rounded-lg px-4 font-medium text-sm text-white transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                p.tenant.contactChannel === 'phone'
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-[#1f7a46] hover:bg-[#19683b]',
              )}
            >
              {p.tenant.contactChannel === 'phone' ? (
                <Phone className="size-4" aria-hidden="true" />
              ) : (
                <MessageCircle className="size-4" aria-hidden="true" />
              )}
              {p.tenant.contactChannel === 'phone' ? 'Llamar' : 'WhatsApp'}
              <span className="sr-only">
                : {p.tenant.contactChannel === 'phone' ? 'llamar por' : 'preguntar por'} {p.title}
              </span>
            </a>
          </div>
        )}
      </Root>
    )
  }

  return (
    <Root
      {...item}
      className={cn(
        swipe,
        'group relative flex min-w-0 flex-col gap-3 rounded-2xl outline-none transition-shadow duration-300 has-[a:focus-visible]:ring-[3px] has-[a:focus-visible]:ring-ring/40 has-[a:focus-visible]:ring-offset-4 has-[a:focus-visible]:ring-offset-background',
        highlight,
        className,
      )}
    >
      <div className="relative">
        <CardImage
          p={p}
          priority={priority}
          sizes={IMAGE_SIZES.portalCard}
          className="aspect-[4/3] rounded-2xl"
        />
        <Badges p={p} />
        {save}
      </div>
      <div className="grid min-w-0 gap-1 px-0.5">
        <Price p={p} size="card" />
        <h3 className="truncate font-medium text-[0.95rem]">{link}</h3>
        {location && (
          <p className="truncate text-muted-foreground text-sm" title={location}>
            {location}
          </p>
        )}
        <Facts p={p} className="mt-1.5 text-foreground/80" />
        {footer && <div className="relative z-[2] mt-2">{footer}</div>}
      </div>
    </Root>
  )
})
