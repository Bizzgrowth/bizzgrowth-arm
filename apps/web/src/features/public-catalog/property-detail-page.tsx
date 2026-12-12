import type { PublicProperty, PublicTenant } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Check, MapPin, Sparkles } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { QueryErrorState } from '@/components/shared/query-error-state'
import { Button } from '@/components/ui/button'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { VideoPlayer } from '@/components/ui/video-player'
import { operationLabel, ReservedTag } from '@/features/portal/portal-card'
import { mediaByUrl, playableVideos, thumbsFor, variantsFor } from '@/features/properties/media'
import { PUBLIC_RETRY_HINT } from '@/features/public/public-copy'
import { PropertyActions } from '@/features/saved/property-actions'
import { isApiError } from '@/lib/api-client'
import { amenityLabel, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { publicPropertyQuery, publicTenantQuery, registerPublicView } from './api'
import { backToListing, LISTING_HREF } from './back-to-listing'
import { CatalogNotFound } from './catalog-not-found'
import { ContactActions, contactHint, propertyContactOf } from './contact-actions'
import { priceLines } from './format'
import { KeyFacts, technicalSheetOf } from './key-facts'
import { PropertyGallery } from './property-gallery'
import { ReservedPanel } from './reserved-panel'
import { SimilarSection } from './similar-section'
import { useNearViewport } from './use-near-viewport'
import { useWide } from './use-wide'

const SHELL = 'mx-auto w-full max-w-[100rem] px-4 sm:px-6 lg:px-10'

// El mapa (y la geografía de contracts, con Zod) va al final de la ficha: se descarga aparte y
// no pesa en la primera pintura. MapLibre ya era diferido dentro de PropertyLocation.
const PropertyLocation = lazy(() =>
  import('@/features/maps/property-location').then((m) => ({ default: m.PropertyLocation })),
)
const MAP_CLASS = 'aspect-[4/3] w-full sm:aspect-[16/8]'

/**
 * Esqueleto de la ficha con las MISMAS medidas que la página (contenedor, botón de volver y
 * galería): es también la primera pintura del documento de la API, que pone la foto
 * principal en el hueco `cover` (LCP sin esperar a JS); al pintar React nada se mueve.
 */
export function DetailSkeleton() {
  return (
    <div className={`${SHELL} grid gap-6 pt-4 pb-16 sm:gap-8 lg:pt-6 lg:pb-24`} aria-busy="true">
      <Skeleton className="h-10 w-48" />
      <div className="grid gap-3 sm:grid-cols-4 sm:grid-rows-2">
        {/* Igual que el botón de la galería: desde `sm` se estira al alto de las dos filas de
            miniaturas (sin `aspect`). Si la foto del documento midiera distinto que la de React,
            esta sería una LCP nueva y tardía (624×468 vs 624×471 en escritorio). */}
        <Skeleton className="relative aspect-[4/3] overflow-hidden rounded-2xl sm:col-span-2 sm:row-span-2 sm:aspect-auto">
          <span data-ssr-slot="cover" hidden />
        </Skeleton>
        {Array.from({ length: 4 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
          <Skeleton key={i} className="hidden aspect-[4/3] rounded-2xl sm:block" />
        ))}
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem] xl:gap-16">
        <div className="grid content-start gap-6">
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <SkeletonText lines={6} />
        </div>
        <Skeleton className="hidden h-96 rounded-2xl lg:block" />
      </div>
    </div>
  )
}

/** Ubicación al final de la ficha: el mapa se carga solo al acercarse a la pantalla. */
function LocationSection({
  p,
  slug,
  lat,
  lng,
}: {
  p: PublicProperty
  slug: string
  lat: number
  lng: number
}) {
  const [ref, near] = useNearViewport<HTMLElement>()
  const placeholder = <Skeleton className={`${MAP_CLASS} rounded-2xl`} />
  return (
    <section ref={ref} className="grid gap-4" aria-labelledby="ubicacion">
      <h2 id="ubicacion" className="font-medium font-serif text-2xl sm:text-3xl">
        {p.locationPrecision === 'approximate' ? 'Ubicación aproximada' : 'Ubicación'}
      </h2>
      {near ? (
        <Suspense fallback={placeholder}>
          <PropertyLocation
            lat={lat}
            lng={lng}
            title={p.title}
            precision={p.locationPrecision}
            audience="public"
            publicRef={{ slug, id: p.id }}
            address={{ line: p.address, zone: p.zone, city: p.city, state: p.state }}
            mapClassName={MAP_CLASS}
          />
        </Suspense>
      ) : (
        placeholder
      )}
    </section>
  )
}

/** Precio con su contexto (venta, canon/mes, administración y precio por m²). */
function PriceBlock({ p, showPrices }: { p: PublicProperty; showPrices: boolean }) {
  const prices = priceLines(p, showPrices)
  if (prices.hidden) {
    return <p className="font-medium font-serif text-3xl">Precio a consultar</p>
  }
  return (
    <div className="grid gap-3">
      {prices.sale && (
        <div>
          <p className="text-muted-foreground text-sm">Precio de venta</p>
          <p className="font-medium font-serif text-[2.1rem] leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]">
            {prices.sale}
          </p>
          {prices.perM2 && (
            <p className="text-muted-foreground text-sm tabular-nums">{prices.perM2}</p>
          )}
        </div>
      )}
      {prices.rent && (
        <div>
          <p className="text-muted-foreground text-sm">Canon de arriendo</p>
          <p
            className={
              prices.sale
                ? 'font-medium font-serif text-2xl tabular-nums'
                : 'font-medium font-serif text-[2.1rem] leading-tight tracking-tight tabular-nums'
            }
          >
            {prices.rent}
            <span className="font-normal font-sans text-base text-muted-foreground"> /mes</span>
          </p>
        </div>
      )}
      {prices.admin && (
        <p className="text-muted-foreground text-sm tabular-nums">
          Administración {prices.admin}/mes
        </p>
      )}
    </div>
  )
}

/** Tarjeta de contacto fija a la derecha (escritorio). */
function ContactCard({ property: p, tenant }: { property: PublicProperty; tenant: PublicTenant }) {
  const contact = propertyContactOf(p, tenant)
  const hint = contactHint(contact)
  return (
    <div className="grid gap-5 rounded-2xl border bg-card p-6 shadow-[0_24px_60px_-30px_rgb(0_0_0/0.35)]">
      <PriceBlock p={p} showPrices={tenant.publicSettings.show_prices} />
      {p.reserved ? (
        <ReservedPanel />
      ) : (
        (contact.whatsapp || contact.call) && (
          <div className="grid gap-3 border-t pt-5">
            <ContactActions contact={contact} layout="card" />
            {hint && (
              <p className="text-pretty text-muted-foreground text-sm leading-relaxed">{hint}</p>
            )}
          </div>
        )
      )}
      <p className="text-muted-foreground text-sm">
        Publicado por <span className="font-medium text-foreground">{tenant.name}</span>
      </p>
    </div>
  )
}

/**
 * Barra de contacto SIEMPRE visible en móvil y tableta (patrón Rightmove): «Agendar visita por
 * WhatsApp» y «Llamar» (sin formularios; el cliente inicia el contacto).
 */
function MobileContactBar({
  property: p,
  tenant,
}: {
  property: PublicProperty
  tenant: PublicTenant
}) {
  const contact = propertyContactOf(p, tenant)
  const visible = Boolean(contact.whatsapp || contact.call)
  useEffect(() => {
    if (!visible) return
    document.body.classList.add('with-contact-bar')
    return () => document.body.classList.remove('with-contact-bar')
  }, [visible])
  if (!visible) return null
  return (
    <div
      data-contact-bar=""
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-lg lg:hidden"
    >
      <div className="mx-auto max-w-2xl">
        <ContactActions contact={contact} layout="bar" />
      </div>
    </div>
  )
}

/** Ficha pública de un inmueble (`/p/$slug/propiedades/$id`). */
export function PropertyDetailPage({ slug, id }: { slug: string; id: string }) {
  const tenant = useQuery(publicTenantQuery(slug))
  const property = useQuery(publicPropertyQuery(slug, id))
  // Tarjeta de contacto (escritorio) o barra fija (móvil/tableta): solo se pinta la que se ve.
  const wide = useWide()
  const p = property.data

  // P-1: una vista por montaje (la API limita por IP).
  useEffect(() => {
    void registerPublicView(slug, id)
  }, [slug, id])

  useEffect(() => {
    if (p && tenant.data) document.title = `${p.title} · ${tenant.data.name}`
  }, [p, tenant.data])

  if (property.isError) {
    if (isApiError(property.error) && property.error.isNotFound) {
      return <CatalogNotFound kind="property" slug={slug} />
    }
    return (
      <div className="mx-auto max-w-3xl px-4 py-20">
        <QueryErrorState
          error={property.error}
          title="No pudimos cargar este inmueble"
          description={PUBLIC_RETRY_HINT}
          onRetry={() => void property.refetch()}
        />
      </div>
    )
  }
  if (!p || !tenant.data) return <DetailSkeleton />

  const showPrices = tenant.data.publicSettings.show_prices
  const sheet = technicalSheetOf(p, showPrices)
  const videos = playableVideos(p.videos, p.media)
  const byUrl = mediaByUrl(p.media)
  const location = [p.zone, p.city, p.state].filter(Boolean).join(', ')

  return (
    <>
      <article className={`${SHELL} grid gap-6 pt-4 pb-16 sm:gap-8 lg:pt-6 lg:pb-24`}>
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" asChild className="-ml-3 w-fit">
            <a href={LISTING_HREF} onClick={backToListing}>
              <ArrowLeft />
              Volver a los inmuebles
            </a>
          </Button>
          <PropertyActions property={p} slug={slug} />
        </div>

        <PropertyGallery
          images={p.images}
          title={p.title}
          videos={videos}
          thumbs={thumbsFor(p.images, byUrl)}
          variants={variantsFor(p.images, byUrl)}
          aiEdited={new Set(p.media.filter((x) => x.aiEdited).map((x) => x.url))}
        />

        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_26rem] xl:gap-16">
          <div className="grid min-w-0 content-start gap-10 lg:gap-12">
            <header className="page-enter grid gap-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {p.reserved && <ReservedTag className="px-3 text-sm [&>svg]:size-3.5" />}
                <span className="rounded-full bg-foreground px-3 py-1 font-medium text-background">
                  {operationLabel(p)}
                </span>
                <span className="rounded-full border px-3 py-1">
                  {PROPERTY_TYPE_LABELS[p.propertyType]}
                </span>
                {p.isFeatured && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-gold px-3 py-1 font-medium text-gold-foreground">
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Destacado
                  </span>
                )}
              </div>
              <h1 className="font-medium font-serif text-[2rem] leading-[1.08] tracking-tight [overflow-wrap:anywhere] sm:text-5xl">
                {p.title}
              </h1>
              {location && (
                <p className="flex items-start gap-2 text-lg text-muted-foreground">
                  <MapPin className="mt-1 size-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{location}</span>
                </p>
              )}
            </header>

            {/* Móvil/tableta: el precio va aquí (en escritorio está en la tarjeta fija). */}
            <div className="grid gap-5 lg:hidden">
              <PriceBlock p={p} showPrices={showPrices} />
              {p.reserved && <ReservedPanel />}
            </div>

            <KeyFacts p={p} />

            {p.description && (
              <section className="grid gap-3" aria-labelledby="descripcion">
                <h2 id="descripcion" className="font-medium font-serif text-2xl sm:text-3xl">
                  Sobre este inmueble
                </h2>
                <p className="max-w-[68ch] whitespace-pre-line text-[1.05rem] text-foreground/85 leading-relaxed [overflow-wrap:anywhere]">
                  {p.description}
                </p>
              </section>
            )}

            {sheet.length > 0 && (
              <section className="grid gap-4" aria-labelledby="ficha-tecnica">
                <h2 id="ficha-tecnica" className="font-medium font-serif text-2xl sm:text-3xl">
                  Ficha técnica
                </h2>
                <dl className="grid gap-x-10 sm:grid-cols-2">
                  {sheet.map((f) => (
                    <div
                      key={f.label}
                      className="flex min-w-0 items-baseline justify-between gap-4 border-b py-3"
                    >
                      <dt className="shrink-0 text-muted-foreground">{f.label}</dt>
                      <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
                        {f.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {p.amenities.length > 0 && (
              <section className="grid gap-4" aria-labelledby="amenidades">
                <h2 id="amenidades" className="font-medium font-serif text-2xl sm:text-3xl">
                  Amenidades
                </h2>
                <ul className="grid gap-x-10 gap-y-3 sm:grid-cols-2">
                  {p.amenities.map((a) => (
                    <li key={a} className="flex min-w-0 items-center gap-2.5">
                      <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{amenityLabel(a)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {videos.length > 0 && (
              <section className="grid gap-4" aria-labelledby="videos">
                <h2 id="videos" className="font-medium font-serif text-2xl sm:text-3xl">
                  {videos.length === 1 ? 'Video' : 'Videos'}
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {videos.map((v, i) => (
                    <VideoPlayer
                      key={v.src}
                      src={v.src}
                      hlsSrc={v.hls}
                      poster={v.poster}
                      posterVariants={v.posterVariants}
                      aspectRatio={v.aspect ?? 16 / 9}
                      title={`${p.title} — video ${i + 1}`}
                      className={videos.length === 1 ? 'sm:col-span-2' : undefined}
                    />
                  ))}
                </div>
              </section>
            )}

            {p.latitude !== null && p.longitude !== null && (
              <LocationSection p={p} slug={slug} lat={p.latitude} lng={p.longitude} />
            )}
          </div>
          <aside
            className="hidden lg:sticky lg:top-24 lg:block lg:self-start"
            aria-label="Contacto"
          >
            {wide && <ContactCard property={p} tenant={tenant.data} />}
          </aside>
        </div>
      </article>
      <SimilarSection slug={slug} property={p} />
      {/* La reservada no tiene contacto directo: sin barra. */}
      {!wide && !p.reserved && <MobileContactBar property={p} tenant={tenant.data} />}
    </>
  )
}
