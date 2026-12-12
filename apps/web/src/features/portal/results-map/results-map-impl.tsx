import type { PortalListItem } from '@inmobiliaria/contracts'
import { LngLatBounds, Marker, Popup } from 'maplibre-gl'
import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/features/maps/geo-utils'
import {
  applyThemePaint,
  createMap,
  type MapLibreMap,
  whenStyleReady,
} from '@/features/maps/map-core'
import { PROPERTY_TYPE_LABELS } from '@/lib/labels'
import { useTheme } from '@/lib/theme'
import { declutter } from './declutter'
import { pinPrice } from './pin-price'
import './results-map.css'

export interface ResultsMapProps {
  items: PortalListItem[]
  activeId: string | null
  onActive: (id: string | null) => void
  /** Celular: el mapa ocupa casi toda la pantalla y se mueve con un dedo. */
  fullscreen: boolean
}

/** Centro de Colombia (sin inmuebles con ubicación). */
const COLOMBIA: [number, number] = [-74.3, 4.6]

const fichaHref = (p: PortalListItem) =>
  `/p/${encodeURIComponent(p.tenant.slug)}/propiedades/${encodeURIComponent(p.id)}`

/** Tarjeta pequeña de la ventana del marcador (DOM con `textContent`: nada de HTML ajeno). */
function popupCard(p: PortalListItem): HTMLElement {
  const link = document.createElement('a')
  link.href = fichaHref(p)
  link.className = 'inmo-results-popup'
  const image = p.coverThumbUrl ?? p.images[0]
  if (image) {
    const img = document.createElement('img')
    img.src = image
    img.alt = ''
    img.loading = 'lazy'
    img.width = 240
    img.height = 150
    link.append(img)
  }
  const body = document.createElement('span')
  body.className = 'inmo-results-popup-body'
  const price = document.createElement('strong')
  price.textContent = pinPrice(p) === 'Consultar' ? 'Precio a consultar' : pinPrice(p)
  const title = document.createElement('span')
  title.textContent = `${PROPERTY_TYPE_LABELS[p.propertyType]} · ${p.title}`
  const place = document.createElement('span')
  place.className = 'inmo-results-popup-muted'
  place.textContent =
    [p.zone, p.city].filter(Boolean).join(', ') +
    (p.locationPrecision === 'approximate' ? ' · ubicación aproximada' : '')
  body.append(price, title, place)
  link.append(body)
  return link
}

/**
 * Mapa del listado (chunk diferido): un marcador con el precio por cada inmueble de la
 * PÁGINA (como Airbnb: lista y mapa muestran lo mismo). Pasar por una tarjeta resalta su marcador
 * y pasar por un marcador resalta su tarjeta (`activeId`); clic = ventana con foto y enlace. Los
 * marcadores son botones (teclado: Tab + Enter). Coordenadas PÚBLICAS de la API (las aproximadas
 * ya vienen desplazadas).
 */
export default function ResultsMapImpl({ items, activeId, onActive, fullscreen }: ResultsMapProps) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markers = useRef(new Map<string, Marker>())
  const popup = useRef<Popup | null>(null)
  const fit = useRef<(() => void) | null>(null)
  const onActiveRef = useRef(onActive)
  onActiveRef.current = onActive
  const { resolvedTheme } = useTheme()
  const themeRef = useRef(resolvedTheme)
  themeRef.current = resolvedTheme

  // Creación única; los datos y el tema se sincronizan en los efectos siguientes.
  useEffect(() => {
    if (!el.current) return
    const map = createMap({
      container: el.current,
      center: COLOMBIA,
      zoom: 5,
      theme: themeRef.current,
      label: 'Mapa de los inmuebles de esta página',
    })
    // Mapa de la búsqueda: la rueda y un dedo lo mueven (no comparte gesto con la página: en
    // escritorio está fijo al lado y en el celular ocupa la vista Mapa).
    map.cooperativeGestures.disable()
    map.once('load', () => fit.current?.())
    // Al terminar cada movimiento, los precios que se tapan quedan como punto.
    map.on('moveend', () => declutter(map, [...markers.current.values()]))
    mapRef.current = map
    const pins = markers.current
    return () => {
      popup.current?.remove()
      for (const m of pins.values()) m.remove()
      pins.clear()
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (map) whenStyleReady(map, () => applyThemePaint(map, resolvedTheme))
  }, [resolvedTheme])

  // Marcadores de la página y encuadre.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    popup.current?.remove()
    for (const m of markers.current.values()) m.remove()
    markers.current.clear()
    const located = items.filter((p) => p.latitude !== null && p.longitude !== null)
    const bounds = new LngLatBounds()
    for (const p of located) {
      const at: [number, number] = [p.longitude as number, p.latitude as number]
      bounds.extend(at)
      const pin = document.createElement('button')
      pin.type = 'button'
      pin.className = 'inmo-price-pin'
      pin.dataset.id = p.id
      pin.textContent = pinPrice(p)
      pin.setAttribute('aria-label', `${p.title}, ${pinPrice(p)}: ver resumen`)
      pin.addEventListener('pointerenter', () => onActiveRef.current(p.id))
      pin.addEventListener('pointerleave', () => onActiveRef.current(null))
      pin.addEventListener('focus', () => onActiveRef.current(p.id))
      pin.addEventListener('blur', () => onActiveRef.current(null))
      pin.addEventListener('click', (e) => {
        e.stopPropagation()
        popup.current?.remove()
        popup.current = new Popup({
          offset: 22,
          maxWidth: '260px',
          className: 'inmo-results-popup-wrap',
        })
          .setLngLat(at)
          .setDOMContent(popupCard(p))
          .addTo(map)
      })
      markers.current.set(
        p.id,
        new Marker({ element: pin, anchor: 'bottom' }).setLngLat(at).addTo(map),
      )
    }
    // Encuadre (las cámaras no esperan al estilo). Se repite al terminar de cargar: para entonces
    // el contenedor fijo ya tiene su tamaño real.
    fit.current = () => {
      map.resize()
      const duration = prefersReducedMotion() ? 0 : 500
      if (located.length === 1) {
        map.easeTo({ center: bounds.getCenter(), zoom: 14, duration })
      } else if (located.length > 1) {
        map.fitBounds(bounds, { padding: fullscreen ? 56 : 80, maxZoom: 15, duration })
      }
    }
    fit.current()
    declutter(map, [...markers.current.values()])
  }, [items, fullscreen])

  // Resaltado compartido con la tarjeta.
  useEffect(() => {
    for (const [id, m] of markers.current) {
      const active = id === activeId
      const pin = m.getElement()
      pin.classList.toggle('is-active', active)
      pin.style.zIndex = active ? '2' : ''
    }
  }, [activeId])

  const missing = items.filter((p) => p.latitude === null || p.longitude === null).length
  return (
    <div className="relative size-full">
      <div ref={el} className="size-full" />
      {missing > 0 && (
        <p className="inmo-results-map-note">
          {missing === 1
            ? '1 inmueble de esta página no tiene ubicación pública'
            : `${missing} inmuebles de esta página no tienen ubicación pública`}
        </p>
      )}
    </div>
  )
}
