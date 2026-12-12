import {
  APPROXIMATE_RADIUS_METERS,
  type LocationPrecision,
  NEARBY_CATEGORIES,
  NEARBY_CATEGORY_LABELS,
  publicCoordinates,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { MapPin, MapPinned, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { geoNearbyQuery, publicNearbyQuery } from './api'
import { DirectionsLinks } from './directions-links'
import { LocationMap, useNearViewport } from './lazy-maps'
import { NEARBY_COLORS } from './nearby-meta'
import { NearbyPlaces } from './nearby-places'

/** Partes de la dirección del inmueble (la línea exacta solo si se puede mostrar). */
export interface LocationAddress {
  line?: string | null
  zone?: string | null
  city?: string | null
  state?: string | null
}

/**
 * Bloque "Ubicación" de una ficha: mapa con estilo propio, pin o zona, "Cómo llegar" y
 * lugares cercanos (que se piden solo cuando el bloque se acerca a la pantalla).
 *  - `internal`: punto exacto; si en el catálogo es aproximada, además se dibuja la zona.
 *  - `public`: respeta la precisión (las coordenadas ya llegan desplazadas de la API) y pide
 *    los lugares cercanos al endpoint público de la propiedad (`publicRef`).
 */
export function PropertyLocation({
  lat,
  lng,
  title,
  precision,
  audience,
  publicRef,
  seed,
  address,
  mapClassName = 'h-72 sm:h-80',
}: {
  /**
   * Ubicación en texto junto al mapa. Público exacto: dirección + barrio + ciudad; público
   * aproximado: SOLO barrio/zona + ciudad (la API tampoco envía la dirección); interno: siempre
   * la dirección completa.
   */
  address?: LocationAddress
  lat: number
  lng: number
  title: string
  precision: LocationPrecision
  audience: 'internal' | 'public'
  /** Catálogo público: slug + id de la propiedad publicada. */
  publicRef?: { slug: string; id: string }
  /** Vista interna: id de la propiedad, para dibujar la MISMA zona desplazada que ve el público. */
  seed?: string
  mapClassName?: string
}) {
  const [ref, visible] = useNearViewport<HTMLDivElement>()
  const internal = useQuery({ ...geoNearbyQuery(lat, lng), enabled: visible && !publicRef })
  const pub = useQuery({
    ...publicNearbyQuery(publicRef?.slug ?? '', publicRef?.id ?? ''),
    enabled: visible && !!publicRef,
  })
  const nearby = publicRef ? pub : internal
  const [activeId, setActiveId] = useState<string | null>(null)
  const approximate = precision === 'approximate'
  const publicArea = audience === 'public' && approximate
  const publicPoint = seed && approximate ? publicCoordinates(lat, lng, 'approximate', seed) : null
  const areaCenter =
    publicPoint?.latitude != null && publicPoint.longitude != null
      ? { lat: publicPoint.latitude, lng: publicPoint.longitude }
      : undefined

  const showLine = audience === 'internal' || !approximate
  const where = [showLine ? address?.line : null, address?.zone, address?.city, address?.state]
    .map((x) => x?.trim())
    .filter(Boolean)
    .join(', ')
  const categories = NEARBY_CATEGORIES.filter((c) =>
    nearby.data?.items.some((i) => i.category === c),
  )

  return (
    <div ref={ref} className="grid gap-4">
      {where && (
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
          <p className="flex min-w-0 items-start gap-2 font-medium">
            <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{where}</span>
          </p>
          {approximate && (
            <span className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-medium text-primary text-xs">
              {audience === 'public' ? 'Ubicación aproximada' : 'Aproximada en el portal'}
            </span>
          )}
        </div>
      )}
      <LocationMap
        lat={lat}
        lng={lng}
        zoom={approximate ? 14.8 : 15.5}
        label={
          publicArea
            ? `Mapa con la zona aproximada de ${title}`
            : `Mapa con la ubicación de ${title}`
        }
        approximateRadius={approximate ? APPROXIMATE_RADIUS_METERS : undefined}
        areaCenter={areaCenter}
        showPinWithArea={audience === 'internal'}
        nearby={nearby.data?.items}
        activeNearbyId={activeId}
        onNearbySelect={setActiveId}
        className={mapClassName}
      />
      {/* Leyenda: qué es el inmueble, la zona y los lugares (colores de categoría). */}
      <ul
        aria-label="Leyenda del mapa"
        className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-xs"
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-3.5 rounded-full border-2 border-white bg-primary shadow-sm dark:border-background"
          />
          {publicArea ? 'Inmueble (zona)' : 'Inmueble'}
        </li>
        {approximate && (
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3.5 rounded-full border-2 border-primary border-dashed bg-primary/20"
            />
            Zona aproximada (radio de {APPROXIMATE_RADIUS_METERS} m)
          </li>
        )}
        {categories.map((c) => (
          <li key={c} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full opacity-85"
              style={{ backgroundColor: NEARBY_COLORS[c] }}
            />
            {NEARBY_CATEGORY_LABELS[c]}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="flex max-w-prose items-start gap-2 text-muted-foreground text-xs">
          {approximate ? (
            <>
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              {audience === 'public'
                ? 'Mostramos la zona del inmueble (radio de 500 m). La dirección exacta te la damos al agendar tu visita.'
                : 'En el catálogo público se muestra solo la zona sombreada (radio de 500 m, desplazada para no delatar el punto), nunca la ubicación exacta.'}
            </>
          ) : (
            <>
              <MapPinned className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {audience === 'public'
                ? 'Ubicación exacta compartida por la inmobiliaria.'
                : 'En el catálogo público se muestra el punto exacto.'}
            </>
          )}
        </p>
        <DirectionsLinks to={{ lat, lng }} approximate={publicArea} />
      </div>
      <div className="grid gap-3">
        <h3 className="font-semibold text-base">Lugares cercanos</h3>
        <NearbyPlaces
          result={nearby.data}
          loading={!visible || nearby.isPending}
          activeId={activeId}
          onActivate={setActiveId}
          approximate={publicArea}
        />
      </div>
    </div>
  )
}
