import type { PropertyDetail } from '@inmobiliaria/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import {
  Archive,
  Bath,
  BedDouble,
  Building2,
  Car,
  CheckCircle2,
  House,
  MapPin,
  Pencil,
  Ruler,
  Star,
} from 'lucide-react'
import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Skeleton, SkeletonText } from '@/components/ui/skeleton'
import { PropertyAffectedAppointments } from '@/features/appointments/components/property-unavailable-notice'
import { usePermissions } from '@/features/auth/use-permissions'
import { PropertyLocation } from '@/features/maps/property-location'
import { isApiError } from '@/lib/api-client'
import { amenityLabel, PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { slideUp, staggerContainer, staggerItem } from '@/motion/presets'
import { SkeletonSwap } from '@/motion/skeleton-swap'
import { displayPrice } from '../../completeness'
import { formatArea, formatCOP } from '../../format'
import { mediaByUrl, playableVideos, thumbsFor, variantsFor } from '../../media'
import { propertyDetailQuery } from '../../queries'
import { AssistantMediaCard } from '../assistant-media/assistant-media-card'
import { ModerationBadge, ModerationNotice } from '../moderation-notice'
import { PropertyActions } from '../property-actions'
import { operationLabel, PropertyStatusBadge } from '../property-bits'
import { PropertyGallery } from '../property-gallery'
import { PropertyVideo } from '../property-video'
import { ReservedNotice } from '../reserved-notice'
import { DetailAside } from './detail-aside'

const route = getRouteApi('/_app/properties/$id/')

export function PropertyDetailPage() {
  const { id } = route.useParams()
  const query = useQuery({
    ...propertyDetailQuery(id),
    // Mientras un video se convierte, la ficha se refresca sola (cada 4 s) hasta que esté listo.
    refetchInterval: (q) =>
      q.state.data?.media.some((m) => m.status === 'processing') ? 4000 : false,
  })
  const navigate = useNavigate()
  const qc = useQueryClient()

  if (query.isError) {
    const notFound = isApiError(query.error) && query.error.isNotFound
    return (
      <EmptyState
        icon={House}
        title={notFound ? 'Propiedad no encontrada' : 'No pudimos cargar la propiedad'}
        description={
          notFound
            ? 'Puede que se haya eliminado o que el enlace sea incorrecto.'
            : query.error.message
        }
        actions={
          <Button variant="outline" asChild>
            <Link to="/properties">Volver a propiedades</Link>
          </Button>
        }
      />
    )
  }

  return (
    <SkeletonSwap loading={!query.data} skeleton={<DetailSkeleton />}>
      {query.data && (
        <DetailContent
          property={query.data}
          // Primero se sale de la ficha; luego se olvida la propiedad borrada (si se quitara antes,
          // la ficha aún montada la volvería a pedir y recibiría 404).
          onDeleted={() =>
            void navigate({ to: '/properties' }).then(() =>
              qc.removeQueries({ queryKey: propertyDetailQuery(id).queryKey }),
            )
          }
        />
      )}
    </SkeletonSwap>
  )
}

function DetailContent({
  property: p,
  onDeleted,
}: {
  property: PropertyDetail
  onDeleted: () => void
}) {
  const { can } = usePermissions()
  const price = displayPrice(p)
  const byUrl = mediaByUrl(p.media)
  const playable = playableVideos(p.videos, p.media)
  const specs: { icon: typeof BedDouble; label: string; value: string }[] = [
    { icon: BedDouble, label: 'Habitaciones', value: String(p.bedrooms ?? 0) },
    { icon: Bath, label: 'Baños', value: String(p.bathrooms ?? 0) },
    { icon: Car, label: 'Parqueaderos', value: String(p.parkingSpots ?? 0) },
    // Depósitos (cuarto útil) junto a parqueaderos; 6 fichas = 3 × 2 (2 × 3 en móvil).
    { icon: Archive, label: 'Depósitos', value: String(p.storageRooms ?? 0) },
    { icon: Ruler, label: 'Área total', value: formatArea(p.totalArea) },
    { icon: Building2, label: 'Área construida', value: formatArea(p.builtArea) },
  ]
  const facts: [string, ReactNode][] = [
    ['Tipo', PROPERTY_TYPE_LABELS[p.propertyType]],
    ['Operación', operationLabel(p)],
    ['Estrato', p.stratum ?? '—'],
    ['Año de construcción', p.yearBuilt ?? '—'],
    ['Administración', p.adminFee ? formatCOP(p.adminFee) : '—'],
  ]
  if (p.isForSale && p.isForRent) {
    facts.splice(
      2,
      0,
      ['Precio de venta', formatCOP(p.price)],
      ['Canon de arriendo', formatCOP(p.rentPrice)],
    )
  }

  return (
    <div className="grid gap-6">
      <m.header
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="visible"
        className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
      >
        <div className="grid min-w-0 gap-2">
          <m.div variants={staggerItem} className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-primary text-xs uppercase tracking-wider">
              {p.propertyCode ?? 'Sin código'} · {PROPERTY_TYPE_LABELS[p.propertyType]}
            </span>
            <PropertyStatusBadge status={p.status} />
            <ModerationBadge moderation={p.moderation} />
            {p.isFeatured && (
              <Badge variant="gold">
                <Star className="fill-current" />
                Destacada
              </Badge>
            )}
          </m.div>
          <m.h1 variants={staggerItem} className="font-bold text-2xl tracking-tight sm:text-3xl">
            {p.title}
          </m.h1>
          <m.p
            variants={staggerItem}
            className="flex items-center gap-1.5 text-muted-foreground text-sm"
          >
            <MapPin className="size-4 shrink-0" aria-hidden="true" />
            {[p.address, p.zone, p.city, p.state].filter(Boolean).join(', ')}
          </m.p>
        </div>
        {/* «Más» también para solo lectura si la propiedad está en el portal (ver/copiar enlace). */}
        <m.div variants={staggerItem} className="flex shrink-0 gap-2 empty:hidden">
          {can('properties:write') && (
            <Button asChild>
              <Link to="/properties/$id/edit" params={{ id: p.id }}>
                <Pencil />
                Editar
              </Link>
            </Button>
          )}
          <PropertyActions property={p} afterDelete={onDeleted} />
        </m.div>
      </m.header>

      <ModerationNotice moderation={p.moderation} media={p.media} propertyId={p.id} />

      <ReservedNotice property={p} />

      <PropertyAffectedAppointments property={p} />

      <m.div variants={slideUp} initial="hidden" animate="visible">
        <PropertyGallery
          images={p.images}
          title={p.title}
          videos={playable}
          thumbs={thumbsFor(p.images, byUrl)}
          variants={variantsFor(p.images, byUrl)}
        />
      </m.div>

      <m.div
        variants={staggerContainer(0.06, 0.1)}
        initial="hidden"
        animate="visible"
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]"
      >
        <div className="grid content-start gap-6">
          <m.div variants={staggerItem} className="@container">
            <Card>
              <CardContent className="grid gap-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-muted-foreground text-xs">{operationLabel(p)}</p>
                    <p className="font-bold font-display text-3xl tabular-nums tracking-tight">
                      {price.value ? formatCOP(price.value) : 'Precio a convenir'}
                      {price.suffix && (
                        <span className="font-medium font-sans text-base text-muted-foreground">
                          {' '}
                          {price.suffix}
                        </span>
                      )}
                    </p>
                  </div>
                  {p.adminFee ? (
                    <p className="text-muted-foreground text-sm">
                      + {formatCOP(p.adminFee)} de administración
                    </p>
                  ) : null}
                </div>
                <ul className="grid grid-cols-2 gap-3 @xl:grid-cols-3">
                  {specs.map(({ icon: Icon, label, value }) => (
                    <li key={label} className="flex items-center gap-3 rounded-xl bg-muted/60 p-3">
                      <span className="flex size-9 items-center justify-center rounded-lg bg-card text-primary shadow-xs">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="grid">
                        <span className="font-semibold tabular-nums">{value}</span>
                        <span className="text-muted-foreground text-xs">{label}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
                  {facts.map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-dashed pb-2">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="text-right font-medium tabular-nums">{v}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </m.div>

          {p.description && (
            <m.div variants={staggerItem}>
              <Card>
                <CardHeader>
                  <CardTitle>Descripción</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="whitespace-pre-line text-pretty text-muted-foreground text-sm leading-relaxed">
                    {p.description}
                  </p>
                </CardContent>
              </Card>
            </m.div>
          )}

          {p.amenities.length > 0 && (
            <m.div variants={staggerItem}>
              <Card>
                <CardHeader>
                  <CardTitle>Amenidades</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="flex flex-wrap gap-2">
                    {p.amenities.map((a) => (
                      <li
                        key={a}
                        className="inline-flex items-center gap-1.5 rounded-full border bg-secondary/60 px-3 py-1 text-sm"
                      >
                        <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                        {amenityLabel(a)}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </m.div>
          )}

          {/* Fotos que el asistente puede enviar por WhatsApp. */}
          <m.div variants={staggerItem}>
            <AssistantMediaCard property={p} />
          </m.div>

          <m.div variants={staggerItem}>
            <Card>
              <CardHeader>
                <CardTitle>Ubicación</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                {p.latitude !== null && p.longitude !== null ? (
                  <PropertyLocation
                    lat={p.latitude}
                    lng={p.longitude}
                    title={p.title}
                    precision={p.locationPrecision}
                    audience="internal"
                    seed={p.id}
                    address={{ line: p.address, zone: p.zone, city: p.city, state: p.state }}
                  />
                ) : (
                  <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground text-sm">
                    Sin coordenadas.{' '}
                    {can('properties:write') && 'Edita la propiedad para ubicarla en el mapa.'}
                  </p>
                )}
              </CardContent>
            </Card>
          </m.div>

          {p.videos.length > 0 && (
            <m.div variants={staggerItem}>
              <Card>
                <CardHeader>
                  <CardTitle>Videos</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  {p.videos.map((v, i) => (
                    <PropertyVideo
                      key={v}
                      url={v}
                      media={byUrl.get(v)}
                      title={`${p.title} — video ${i + 1}`}
                    />
                  ))}
                </CardContent>
              </Card>
            </m.div>
          )}
        </div>

        <DetailAside property={p} />
      </m.div>
    </div>
  )
}

function DetailSkeleton() {
  return (
    <div className="grid gap-6" aria-hidden="true">
      <div className="grid gap-2">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="h-8 w-3/4 max-w-xl" />
        <Skeleton className="h-4 w-64" />
      </div>
      <Skeleton className="aspect-[16/10] w-full rounded-2xl sm:aspect-auto sm:h-80" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid gap-6">
          <div className="grid gap-4 rounded-2xl border p-5">
            <Skeleton className="h-9 w-56" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: placeholders estáticos
                <Skeleton key={i} className="h-16 rounded-xl" />
              ))}
            </div>
            <SkeletonText lines={3} />
          </div>
          <div className="rounded-2xl border p-5">
            <SkeletonText lines={5} />
          </div>
        </div>
        <div className="grid content-start gap-6">
          <Skeleton className="h-52 rounded-2xl" />
          <Skeleton className="h-36 rounded-2xl" />
        </div>
      </div>
    </div>
  )
}
