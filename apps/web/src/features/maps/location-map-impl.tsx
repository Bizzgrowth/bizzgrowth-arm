import type { NearbyPlace } from '@inmobiliaria/contracts'
import { type GeoJSONSource, Marker, Popup } from 'maplibre-gl'
import { useEffect, useRef } from 'react'
import { useTheme } from '@/lib/theme'
import { circlePolygon, formatDistance } from './geo-utils'
import {
  applyThemePaint,
  createMap,
  createPinElement,
  type MapLibreMap,
  moveCamera,
  whenStyleReady,
} from './map-core'
import { MAP_PALETTES } from './map-style'

// Para la precarga en reposo (lazy-maps.tsx): mismo chunk que el componente.
export { warmMapAssets } from './map-core'

import { NEARBY_COLORS } from './nearby-meta'

export interface LocationMapProps {
  lat: number
  lng: number
  zoom?: number
  /** Nombre accesible del mapa. */
  label: string
  /** Círculo de zona (radio en m) en lugar del pin. */
  approximateRadius?: number
  /** Centro del círculo si no es el pin (la zona pública está desplazada). */
  areaCenter?: { lat: number; lng: number }
  /** Además del círculo, muestra el pin (vista interna: la zona es lo que verá el público). */
  showPinWithArea?: boolean
  /** Sin ubicación todavía: solo centra el mapa (sin pin ni zona). */
  empty?: boolean
  /** Si existe: clic en el mapa o arrastrar el pin elige la ubicación. */
  onPick?: (lat: number, lng: number) => void
  nearby?: NearbyPlace[]
  /** Lugar cercano resaltado (se abre su ventana). */
  activeNearbyId?: string | null
  onNearbySelect?: (id: string) => void
}

const AREA = 'inmo-area'
const NEARBY = 'inmo-nearby'

function nearbyGeoJson(items: NearbyPlace[]) {
  return {
    type: 'FeatureCollection' as const,
    features: items.map((p) => ({
      type: 'Feature' as const,
      id: p.id,
      properties: {
        id: p.id,
        name: p.name,
        kind: p.kind,
        distance: formatDistance(p.distanceMeters),
        color: NEARBY_COLORS[p.category],
      },
      geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
    })),
  }
}

function popupNode(name: string, detail: string) {
  const root = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = name
  const sub = document.createElement('div')
  sub.style.opacity = '0.75'
  sub.textContent = detail
  root.append(title, sub)
  return root
}

/**
 * Mapa de UNA ubicación: pin (arrastrable si hay `onPick`), zona aproximada y lugares
 * cercanos. Se carga diferido (ver `lazy-maps.tsx`).
 */
export default function LocationMapImpl({
  lat,
  lng,
  zoom = 15,
  label,
  approximateRadius,
  areaCenter,
  showPinWithArea = false,
  empty = false,
  onPick,
  nearby,
  activeNearbyId,
  onNearbySelect,
}: LocationMapProps) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markerRef = useRef<Marker | null>(null)
  const zoomRef = useRef(zoom)
  const popupRef = useRef<Popup | null>(null)
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick
  const onSelectRef = useRef(onNearbySelect)
  onSelectRef.current = onNearbySelect
  const { resolvedTheme } = useTheme()
  const themeRef = useRef(resolvedTheme)
  themeRef.current = resolvedTheme

  // Creación única; las props se sincronizan en los efectos siguientes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: inicialización única
  useEffect(() => {
    if (!el.current) return
    const map = createMap({
      container: el.current,
      center: [lng, lat],
      zoom,
      theme: themeRef.current,
      label,
    })
    map.on('click', (e) => {
      const hit = map.getLayer(NEARBY)
        ? map.queryRenderedFeatures(e.point, { layers: [NEARBY] })[0]
        : undefined
      const id = hit?.properties?.id
      if (typeof id === 'string') {
        onSelectRef.current?.(id)
        return
      }
      onPickRef.current?.(e.lngLat.lat, e.lngLat.lng)
    })
    map.on('mouseenter', NEARBY, () => {
      map.getCanvas().style.cursor = 'pointer'
    })
    map.on('mouseleave', NEARBY, () => {
      map.getCanvas().style.cursor = onPickRef.current ? 'crosshair' : ''
    })
    if (onPickRef.current) map.getCanvas().style.cursor = 'crosshair'
    mapRef.current = map
    return () => {
      popupRef.current?.remove()
      markerRef.current?.remove()
      map.remove()
      mapRef.current = null
      markerRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (map) whenStyleReady(map, () => applyThemePaint(map, resolvedTheme))
  }, [resolvedTheme])

  // Primitivos: un objeto nuevo en cada render no debe repetir el efecto.
  const areaLat = areaCenter?.lat
  const areaLng = areaCenter?.lng

  // Pin y zona.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const areaAt =
      areaLat !== undefined && areaLng !== undefined ? { lat: areaLat, lng: areaLng } : { lat, lng }
    const area = approximateRadius && !empty ? circlePolygon(areaAt, approximateRadius) : null
    // Pin exacto (o vista interna con zona); en el público con zona aproximada, una insignia
    // con la casa en el CENTRO de la zona: el inmueble siempre se distingue de los lugares.
    const variant: 'pin' | 'area' | null = empty ? null : !area || showPinWithArea ? 'pin' : 'area'
    const at = variant === 'area' ? areaAt : { lat, lng }
    if (markerRef.current && markerRef.current.getElement().dataset.variant !== variant) {
      markerRef.current.remove()
      markerRef.current = null
    }
    if (variant) {
      if (!markerRef.current) {
        const draggable = variant === 'pin' && !!onPickRef.current
        const element = createPinElement({ label, draggable, pulse: !draggable, variant })
        element.dataset.variant = variant
        const marker = new Marker({
          element,
          anchor: variant === 'area' ? 'center' : 'bottom',
          draggable,
        })
          .setLngLat([at.lng, at.lat])
          .addTo(map)
        marker.on('dragend', () => {
          const p = marker.getLngLat()
          onPickRef.current?.(p.lat, p.lng)
        })
        markerRef.current = marker
      } else {
        markerRef.current.setLngLat([at.lng, at.lat])
      }
    }
    whenStyleReady(map, () => {
      const palette = MAP_PALETTES[themeRef.current]
      const source = map.getSource<GeoJSONSource>(AREA)
      const data = area ?? { type: 'FeatureCollection' as const, features: [] }
      if (source) source.setData(data)
      else {
        map.addSource(AREA, { type: 'geojson', data })
        map.addLayer({
          id: `${AREA}-fill`,
          type: 'fill',
          source: AREA,
          paint: { 'fill-color': palette.primary, 'fill-opacity': 0.2 },
        })
        map.addLayer({
          id: `${AREA}-line`,
          type: 'line',
          source: AREA,
          paint: { 'line-color': palette.primary, 'line-width': 2.5, 'line-dasharray': [2, 1.5] },
        })
      }
    })
    // El zoom solo se impone cuando cambia la prop (p. ej. al ubicar por primera vez); así
    // arrastrar el pin no deshace el zoom que eligió el usuario.
    const zoomChanged = zoomRef.current !== zoom
    zoomRef.current = zoom
    moveCamera(map, [lng, lat], zoomChanged ? zoom : undefined)
  }, [lat, lng, approximateRadius, areaLat, areaLng, showPinWithArea, empty, label, zoom])

  // El color de la zona sigue al tema.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    whenStyleReady(map, () => {
      const c = MAP_PALETTES[resolvedTheme].primary
      if (map.getLayer(`${AREA}-fill`)) map.setPaintProperty(`${AREA}-fill`, 'fill-color', c)
      if (map.getLayer(`${AREA}-line`)) map.setPaintProperty(`${AREA}-line`, 'line-color', c)
      if (map.getLayer(NEARBY)) {
        map.setPaintProperty(NEARBY, 'circle-stroke-color', MAP_PALETTES[resolvedTheme].halo)
      }
    })
  }, [resolvedTheme])

  // Lugares cercanos.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const data = nearbyGeoJson(nearby ?? [])
    whenStyleReady(map, () => {
      const source = map.getSource<GeoJSONSource>(NEARBY)
      if (source) {
        source.setData(data)
        return
      }
      map.addSource(NEARBY, { type: 'geojson', data })
      map.addLayer({
        id: NEARBY,
        type: 'circle',
        source: NEARBY,
        // Discretos frente al inmueble: pequeños, algo translúcidos y con su color de categoría.
        paint: {
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.85,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3, 17, 5.5],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': MAP_PALETTES[themeRef.current].halo,
        },
      })
    })
  }, [nearby])

  // Ventana del lugar activo.
  useEffect(() => {
    const map = mapRef.current
    popupRef.current?.remove()
    popupRef.current = null
    if (!map || !activeNearbyId) return
    const place = nearby?.find((p) => p.id === activeNearbyId)
    if (!place) return
    popupRef.current = new Popup({ offset: 10, closeButton: true, maxWidth: '240px' })
      .setLngLat([place.lng, place.lat])
      .setDOMContent(
        popupNode(place.name, `${place.kind} · ${formatDistance(place.distanceMeters)}`),
      )
      .addTo(map)
  }, [activeNearbyId, nearby])

  return <div ref={el} className="size-full" />
}
