import {
  APPROXIMATE_RADIUS_METERS,
  type GeoPlace,
  type LocationPrecision,
  publicCoordinates,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import {
  Crosshair,
  EyeOff,
  Info,
  Loader2,
  MapPin,
  MapPinned,
  MousePointerClick,
  Move,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { normalizeText } from '@/lib/utils'
import { AddressSearch } from './address-search'
import { geoAreaQuery, geoReverseQuery } from './api'
import { CITY_CENTERS } from './city-centers'
import { COLOMBIA_CENTER, COLOMBIA_ZOOM, precisionNotice } from './geo-precision'
import { round6 } from './geo-utils'
import { LOCATE_MESSAGES, LocateError, locateDevice, zoomForAccuracy } from './geolocation'
import { LocationMap } from './lazy-maps'

type Source = 'map' | 'gps' | 'search' | null

export interface LocationPickerProps {
  lat: number | null
  lng: number | null
  precision: LocationPrecision
  /**
   * Municipio y departamento del formulario: el buscador se restringe a ellos y, sin
   * coordenadas, el mapa abre en ese municipio (sin ciudad: el de la inmobiliaria).
   */
  city?: string
  state?: string
  onChange: (lat: number | null, lng: number | null) => void
  onPrecisionChange: (precision: LocationPrecision) => void
  /**
   * Rellenar campos de dirección vacíos con un resultado (búsqueda o pin). `typed` = lo que el
   * usuario escribió en el buscador (una dirección se guarda tal cual, no la de OSM).
   */
  onAddress?: (place: GeoPlace, typed?: string) => void
  /** Id de la propiedad (edición): la zona dibujada es exactamente la pública. */
  seed?: string
}

/**
 * Selector de ubicación del formulario de propiedad: buscador de direcciones, clic en el mapa,
 * pin arrastrable, "Usar mi ubicación" y precisión pública (zona aproximada o punto exacto).
 */
export function LocationPicker({
  lat,
  lng,
  precision,
  city,
  state,
  onChange,
  onPrecisionChange,
  onAddress,
  seed,
}: LocationPickerProps) {
  const has = lat !== null && lng !== null
  const [source, setSource] = useState<Source>(null)
  const [locating, setLocating] = useState(false)
  // Zoom según la precisión de la última lectura del dispositivo (GPS fino → calle).
  const [gpsZoom, setGpsZoom] = useState<number | null>(null)
  // Aviso de un resultado aproximado (cruce, vía o centro del municipio) hasta que se ajuste a mano.
  const [notice, setNotice] = useState<string | null>(null)
  const areaCity = useDebouncedValue(city ?? '', 500)
  const areaState = useDebouncedValue(state ?? '', 500)
  const areaQuery = useQuery(geoAreaQuery({ city: areaCity, state: areaState }))
  const area = areaQuery.data?.area ?? null
  // Sin coordenadas: el municipio (o una ciudad conocida al instante); si no, todo el país.
  const hint = CITY_CENTERS[normalizeText(city ?? '')]
  const fallbackCenter: readonly [number, number] = area
    ? [area.lat, area.lng]
    : (hint ?? COLOMBIA_CENTER)
  const fallbackZoom = area || hint ? 13 : COLOMBIA_ZOOM
  // Dirección del punto elegido en el mapa o por GPS (para sugerir llenar el formulario).
  const reverse = useQuery({
    ...geoReverseQuery(lat ?? 0, lng ?? 0),
    enabled: has && (source === 'map' || source === 'gps'),
  })
  const suggestion = source === 'map' || source === 'gps' ? reverse.data?.place : null

  const pick = (la: number, ln: number, from: Source) => {
    setSource(from)
    if (from !== 'search') setNotice(null)
    onChange(round6(la), round6(ln))
  }

  const locate = async () => {
    setLocating(true)
    try {
      const pos = await locateDevice()
      setGpsZoom(zoomForAccuracy(pos.accuracy))
      pick(pos.lat, pos.lng, 'gps')
      if (pos.accuracy > 100) {
        toast.message(
          `Ubicación aproximada (±${Math.round(pos.accuracy)} m): ajusta el pin si hace falta.`,
        )
      }
    } catch (err) {
      toast.error(err instanceof LocateError ? err.message : LOCATE_MESSAGES.unavailable)
    } finally {
      setLocating(false)
    }
  }

  // Con zona aproximada se aleja un poco para que el círculo (≈ 1 km) quepa; una lectura imprecisa
  // del dispositivo aleja más para ver toda la zona donde puede estar el inmueble.
  const baseZoom = precision === 'approximate' ? 15 : 16
  const pinZoom = source === 'gps' && gpsZoom !== null ? Math.min(baseZoom, gpsZoom) : baseZoom
  const center: readonly [number, number] = has ? [lat, lng] : fallbackCenter
  const pub = has && seed ? publicCoordinates(lat, lng, 'approximate', seed) : null
  const areaCenter =
    pub?.latitude != null && pub.longitude != null
      ? { lat: pub.latitude, lng: pub.longitude }
      : undefined

  return (
    <div className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <AddressSearch
          className="flex-1"
          city={city}
          state={state}
          bias={has ? { lat, lng } : undefined}
          onSelect={(place, typed) => {
            pick(place.lat, place.lng, 'search')
            setNotice(precisionNotice(place))
            onAddress?.(place, typed)
          }}
        />
        <Button type="button" variant="outline" onClick={locate} disabled={locating}>
          {locating ? <Loader2 className="animate-spin" /> : <Crosshair />}
          Usar mi ubicación
        </Button>
      </div>

      <div className="relative">
        <LocationMap
          lat={center[0]}
          lng={center[1]}
          zoom={has ? pinZoom : fallbackZoom}
          empty={!has}
          label="Mapa para ubicar el inmueble: haz clic en el mapa o arrastra el pin"
          approximateRadius={precision === 'approximate' ? APPROXIMATE_RADIUS_METERS : undefined}
          areaCenter={areaCenter}
          showPinWithArea
          onPick={(la, ln) => pick(la, ln, 'map')}
          className="h-72 sm:h-80"
        />
        {!has && (
          <p className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full border bg-card/90 px-3 py-1.5 font-medium text-xs shadow-sm backdrop-blur">
            <MousePointerClick className="size-3.5" aria-hidden="true" />
            Haz clic en el mapa para ubicar el inmueble
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" aria-live="polite">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
            {has ? (
              <span className="tabular-nums">
                {lat.toFixed(5)}, {lng.toFixed(5)}
              </span>
            ) : (
              <span className="text-muted-foreground">Sin ubicación</span>
            )}
          </span>
          {has && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground text-xs">
              <Move className="size-3.5" aria-hidden="true" />
              Arrastra el pin para ajustar
            </span>
          )}
        </p>
        {has && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSource(null)
              onChange(null, null)
            }}
          >
            <X />
            Quitar ubicación
          </Button>
        )}
      </div>

      {notice && has && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm"
        >
          <Info
            className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>{notice}</span>
        </p>
      )}

      {suggestion && onAddress && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-secondary/50 px-3 py-2 text-sm">
          <span className="min-w-0">
            <span className="text-muted-foreground">Dirección detectada: </span>
            <span className="font-medium">{suggestion.label}</span>
          </span>
          <Button type="button" size="sm" variant="secondary" onClick={() => onAddress(suggestion)}>
            Completar campos vacíos
          </Button>
        </div>
      )}

      <div className="grid gap-2 rounded-xl border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-sm">En el catálogo público mostrar</span>
          <SegmentedControl
            label="Precisión de la ubicación en el catálogo público"
            size="sm"
            value={precision}
            onChange={onPrecisionChange}
            options={[
              { value: 'approximate', label: 'Zona aproximada', icon: EyeOff },
              { value: 'exact', label: 'Punto exacto', icon: MapPinned },
            ]}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          {precision === 'approximate'
            ? `Recomendado: el público verá un círculo de ~500 m que contiene el inmueble sin estar centrado en él (privacidad del propietario).${seed ? ' Lo sombreado es exactamente esa zona.' : ' La zona definitiva se calcula al guardar.'}`
            : 'El catálogo mostrará el pin en la ubicación exacta. Úsalo solo si el propietario lo autoriza (p. ej. locales comerciales).'}
        </p>
      </div>
    </div>
  )
}
