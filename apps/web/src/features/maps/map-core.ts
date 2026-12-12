import {
  AttributionControl,
  type LngLatLike,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import './maps.css'
// El worker se empaqueta como un chunk .js propio y se sirve desde /assets (CSP worker-src 'self':
// sin blobs). MapLibre 6 calcula su URL con import.meta.url, que tras el empaquetado no apunta
// al archivo correcto.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { prefersReducedMotion } from './geo-utils'
import {
  absoluteUrl,
  buildMapStyle,
  isTileTemplate,
  MAP_GLYPHS_URL,
  MAP_TILES_URL,
  type MapTheme,
  navigationBounds,
  themePaint,
} from './map-style'

/*
 * Núcleo del mapa (chunk diferido: se descarga cuando un mapa se acerca a la pantalla o, antes,
 * en reposo mientras se ve la página; ver `prefetchMap` en lazy-maps.tsx).
 */

setWorkerUrl(workerUrl)

/** Fuentes que casi todo mapa necesita (rótulos de vías y barrios, ciudades) — rango latino. */
const WARM_GLYPHS = ['Noto Sans Regular', 'Noto Sans Bold']

/**
 * Deja en la caché HTTP el worker de MapLibre y los glifos básicos (baja prioridad): cuando el
 * mapa se crea, solo faltan las teselas. Solo con el mapa propio (mismo origen).
 */
export function warmMapAssets() {
  const low: RequestInit = { priority: 'low', credentials: 'same-origin' }
  void fetch(workerUrl, low).catch(() => {})
  if (!isTileTemplate(MAP_TILES_URL)) return
  for (const stack of WARM_GLYPHS) {
    const url = absoluteUrl(MAP_GLYPHS_URL)
      .replace('{fontstack}', encodeURIComponent(stack))
      .replace('{range}', '0-255')
    void fetch(url, low).catch(() => {})
  }
}

/** Textos de los controles de MapLibre en español. */
export const MAP_LOCALE_ES: Record<string, string> = {
  'AttributionControl.ToggleAttribution': 'Mostrar u ocultar créditos',
  'AttributionControl.MapFeedback': 'Reportar un error del mapa',
  'FullscreenControl.Enter': 'Pantalla completa',
  'FullscreenControl.Exit': 'Salir de pantalla completa',
  'GeolocateControl.FindMyLocation': 'Mi ubicación',
  'GeolocateControl.LocationNotAvailable': 'Ubicación no disponible',
  'LogoControl.Title': 'MapLibre',
  'Map.Title': 'Mapa',
  'Marker.Title': 'Marcador',
  'NavigationControl.ResetBearing': 'Orientar al norte',
  'NavigationControl.ZoomIn': 'Acercar',
  'NavigationControl.ZoomOut': 'Alejar',
  'Popup.Close': 'Cerrar',
  'ScaleControl.Feet': 'pies',
  'ScaleControl.Meters': 'm',
  'ScaleControl.Kilometers': 'km',
  'ScaleControl.Miles': 'mi',
  'ScaleControl.NauticalMiles': 'mn',
  'CooperativeGesturesHandler.WindowsHelpText': 'Usa Ctrl + rueda del ratón para acercar el mapa',
  'CooperativeGesturesHandler.MacHelpText': 'Usa ⌘ + desplazamiento para acercar el mapa',
  'CooperativeGesturesHandler.MobileHelpText': 'Usa dos dedos para mover el mapa',
}

export interface CreateMapOptions {
  container: HTMLElement
  center: [number, number]
  zoom: number
  theme: MapTheme
  /** Nombre accesible del lienzo (lectores de pantalla). */
  label: string
  /** Muestra los botones de zoom (por defecto sí). */
  controls?: boolean
}

/**
 * Crea un mapa con el estilo propio, textos en español, gestos cooperativos (la rueda y un
 * dedo NO mueven el mapa: no atrapa el scroll de la página), atribución compacta y teclado
 * (flechas para desplazar, + / − para el zoom cuando el mapa tiene el foco).
 */
export function createMap(opts: CreateMapOptions): MapLibreMap {
  const maxBounds = navigationBounds(opts.center)
  const map = new MapLibreMap({
    container: opts.container,
    style: buildMapStyle(opts.theme),
    center: opts.center,
    zoom: opts.zoom,
    maxZoom: 19,
    minZoom: maxBounds ? 4 : 3,
    maxBounds,
    cooperativeGestures: true,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    locale: MAP_LOCALE_ES,
    fadeDuration: prefersReducedMotion() ? 0 : 200,
  })
  map.touchZoomRotate.disableRotation()
  map.keyboard.enable()
  map.addControl(new AttributionControl({ compact: true }), 'bottom-right')
  if (opts.controls !== false) {
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
  }
  map.getContainer().classList.add('inmo-map')
  // Primer `idle`: estilo, teselas y glifos cargados y pintados (lo usan las pruebas E2E y la
  // medición de "mapa visible").
  map.once('idle', () => {
    map.getContainer().dataset.mapReady = 'true'
  })
  // En mapas angostos (móvil) los créditos quedan plegados tras el botón "i" (lo admiten las
  // guías de atribución de OSM para pantallas pequeñas); en escritorio se ven siempre.
  map.once('load', () => {
    if (map.getContainer().clientWidth >= 640) return
    const attrib = map.getContainer().querySelector('.maplibregl-ctrl-attrib')
    attrib?.classList.remove('maplibregl-compact-show')
    attrib?.removeAttribute('open')
  })
  const canvas = map.getCanvas()
  canvas.setAttribute('aria-label', opts.label)
  canvas.setAttribute('role', 'application')
  canvas.setAttribute('aria-roledescription', 'mapa')
  return map
}

/** Cambia el tema SIN recargar el estilo (conserva teselas y capas propias). */
export function applyThemePaint(map: MapLibreMap, theme: MapTheme) {
  for (const [layer, prop, value] of themePaint(theme)) {
    if (!map.getLayer(layer)) continue
    // Las propiedades vienen del mismo estilo que ya validó MapLibre.
    map.setPaintProperty(layer, prop, value)
  }
}

/** Mueve la cámara con animación salvo con movimiento reducido. */
export function moveCamera(map: MapLibreMap, center: LngLatLike, zoom?: number) {
  const opts = zoom === undefined ? { center } : { center, zoom }
  if (prefersReducedMotion()) map.jumpTo(opts)
  else map.easeTo({ ...opts, duration: 600 })
}

/** Ejecuta `fn` cuando el estilo esté listo (inmediato si ya lo está). */
export function whenStyleReady(map: MapLibreMap, fn: () => void) {
  if (map.isStyleLoaded()) fn()
  else map.once('load', fn)
}

/** Elemento DOM del pin del inmueble (gota con punto central y halo opcional). */
/** Casa (trazo blanco) dentro del marcador del inmueble. */
const HOUSE_ICON =
  '<path class="inmo-pin-house" d="M12 21.5 24 12l12 9.5V34a1.5 1.5 0 0 1-1.5 1.5h-6v-8h-9v8h-6A1.5 1.5 0 0 1 12 34Z"/>'

/**
 * Marcador del INMUEBLE (DOM sobre el lienzo: siempre por encima de los lugares cercanos).
 * `pin`: gota grande del color de marca con una casa, sombra y halo (ubicación exacta o vista
 * interna). `area`: insignia redonda con la casa en el centro de la zona aproximada (público).
 * El halo pulsa solo sin movimiento reducido (maps.css).
 */
export function createPinElement(opts: {
  label: string
  draggable?: boolean
  pulse?: boolean
  variant?: 'pin' | 'area'
}) {
  const variant = opts.variant ?? 'pin'
  const el = document.createElement('div')
  el.className = variant === 'area' ? 'inmo-pin inmo-pin-area' : 'inmo-pin'
  el.dataset.draggable = String(!!opts.draggable)
  el.setAttribute('role', 'img')
  el.setAttribute('aria-label', opts.label)
  el.innerHTML =
    variant === 'area'
      ? `<svg viewBox="0 0 48 48" aria-hidden="true"><circle class="inmo-pin-body" cx="24" cy="24" r="21"/>${HOUSE_ICON}</svg>`
      : `<svg viewBox="0 0 48 60" aria-hidden="true"><path class="inmo-pin-body" d="M24 2C12 2 2.5 11.3 2.5 22.8 2.5 38 24 58 24 58s21.5-20 21.5-35.2C45.5 11.3 36 2 24 2Z"/><g transform="translate(0 0.5)">${HOUSE_ICON}</g></svg>`
  if (opts.pulse) {
    const pulse = document.createElement('span')
    pulse.className = 'inmo-pin-pulse'
    el.appendChild(pulse)
  }
  return el
}

export type { MapLibreMap }
