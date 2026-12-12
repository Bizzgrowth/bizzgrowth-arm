import type { Map as MapLibreMap } from 'maplibre-gl'

/*
 * Estilo PROPIO del mapa sobre teselas vectoriales con esquema OpenMapTiles. Por defecto
 * son las PROPIAS: `colombia.pmtiles` generado con Planetiler desde OpenStreetMap
 * (Geofabrik) y entregado tesela a tesela (`/tiles/v/colombia/{z}/{x}/{y}.mvt`, go-pmtiles detrás
 * de Caddy), más los glifos Noto Sans en `/tiles/fonts/` (ver docs/arquitectura/MAPA-PROPIO.md).
 * La fuente va declarada en el estilo (sin TileJSON): el primer cuadro solo espera las teselas.
 * Con `VITE_MAP_TILES_URL` apuntando a un TileJSON (p. ej. OpenFreeMap) se vuelve a un servidor
 * externo sin tocar el estilo (desarrollo sin el perfil `mapa`, o vuelta atrás en producción).
 * Colores derivados de los tokens OKLCH de `styles/index.css` (convertidos a hex: el motor de
 * estilos de MapLibre no entiende `oklch()`), en claro y oscuro con las MISMAS capas: cambiar de
 * tema solo cambia pinturas (`applyThemePaint`), sin recargar teselas ni perder las capas propias.
 * El estilo no usa iconos (sin sprite): los lugares cercanos son círculos de color.
 * Este archivo solo importa TIPOS de maplibre: no arrastra la librería al chunk de la página.
 */

export type StyleSpecification = Exclude<Parameters<MapLibreMap['setStyle']>[0], string | null>
export type LayerSpecification = StyleSpecification['layers'][number]
export type MapTheme = 'light' | 'dark'
/** Nombre de una propiedad de pintura (para `setPaintProperty`). */
export type PaintName = Parameters<MapLibreMap['setPaintProperty']>[1]
export type PaintValue = Parameters<MapLibreMap['setPaintProperty']>[2]
type LineLayer = Extract<LayerSpecification, { type: 'line' }>
type SymbolLayer = Extract<LayerSpecification, { type: 'symbol' }>
type Filter = NonNullable<LineLayer['filter']>
type LineWidth = NonNullable<NonNullable<LineLayer['paint']>['line-width']>
type TextField = NonNullable<NonNullable<SymbolLayer['layout']>['text-field']>
type VectorSource = Extract<StyleSpecification['sources'][string], { type: 'vector' }>

/** Plantilla `{z}/{x}/{y}` (teselas propias) o, si no la tiene, la URL de un TileJSON. */
export const MAP_TILES_URL =
  import.meta.env.VITE_MAP_TILES_URL || '/tiles/v/colombia/{z}/{x}/{y}.mvt'
export const MAP_GLYPHS_URL =
  import.meta.env.VITE_MAP_GLYPHS_URL || '/tiles/fonts/{fontstack}/{range}.pbf'

/** Zoom máximo con datos (Planetiler genera hasta z14; MapLibre amplía desde ahí). */
export const MAP_DATA_MAXZOOM = 14

/**
 * Área que cubre el extracto de Colombia de Geofabrik (incluye San Andrés y Providencia; es el
 * mismo valor que Planetiler guarda en el archivo). Fuera solo hay agua y tierra lisa.
 */
export const MAP_DATA_BOUNDS: [number, number, number, number] = [-83.24, -4.26, -66.81, 16.6]

/** Las teselas son una plantilla `{z}/{x}/{y}` (sin TileJSON). */
export const isTileTemplate = (url: string) => url.includes('{z}')

/**
 * URL absoluta: MapLibre pide teselas y glifos desde su worker, que no resuelve rutas relativas.
 * Concatenación de texto (no `new URL`): los marcadores `{z}`/`{fontstack}` no deben codificarse.
 */
export function absoluteUrl(url: string, origin = globalThis.location?.origin ?? ''): string {
  return url.startsWith('/') && !url.startsWith('//') ? `${origin}${url}` : url
}

const link = (href: string, text: string) =>
  `<a href="${href}" target="_blank" rel="noopener">${text}</a>`

/**
 * Atribución exigida por las licencias: ODbL de OpenStreetMap (siempre) y © OpenMapTiles (el
 * esquema de las teselas, CC-BY 4.0). OpenFreeMap solo si se usan sus servidores.
 */
export function mapAttribution(url = MAP_TILES_URL): string {
  const parts = [
    link('https://www.openmaptiles.org/', '© OpenMapTiles'),
    `Datos de ${link('https://www.openstreetmap.org/copyright', '© OpenStreetMap')}`,
  ]
  if (/openfreemap\.org/i.test(url)) parts.unshift(link('https://openfreemap.org', 'OpenFreeMap'))
  return parts.join(' ')
}

export const MAP_ATTRIBUTION = mapAttribution()

/** Margen (grados) alrededor de los datos: se ve el océano y la frontera sin perderse. */
const BOUNDS_MARGIN = 3

/**
 * Límites de navegación con las teselas propias: el área de los datos (Colombia) con margen, para
 * no pasear hasta un mapa vacío. `undefined` con un servidor externo (mundo entero) o si el
 * centro pedido está fuera del área (una ubicación de fuera no se "corrige").
 */
export function navigationBounds(
  center: readonly [number, number],
  url = MAP_TILES_URL,
): [[number, number], [number, number]] | undefined {
  if (!isTileTemplate(url)) return undefined
  const [w, s, e, n] = MAP_DATA_BOUNDS
  const m = BOUNDS_MARGIN
  const b: [[number, number], [number, number]] = [
    [w - m, s - m],
    [e + m, n + m],
  ]
  const [lng, lat] = center
  return lng >= b[0][0] && lng <= b[1][0] && lat >= b[0][1] && lat <= b[1][1] ? b : undefined
}

/** Fuente vectorial del estilo: plantilla propia (con límites y zoom) o TileJSON externo. */
export function tileSource(url = MAP_TILES_URL, origin?: string): VectorSource {
  const attribution = mapAttribution(url)
  if (!isTileTemplate(url)) return { type: 'vector', url, attribution }
  return {
    type: 'vector',
    tiles: [absoluteUrl(url, origin)],
    minzoom: 0,
    maxzoom: MAP_DATA_MAXZOOM,
    bounds: MAP_DATA_BOUNDS,
    attribution,
  }
}

export interface MapPalette {
  land: string
  residential: string
  park: string
  wood: string
  water: string
  waterway: string
  building: string
  buildingOutline: string
  roadMinor: string
  roadMajor: string
  roadCasing: string
  motorway: string
  motorwayCasing: string
  path: string
  rail: string
  boundary: string
  label: string
  labelStrong: string
  labelWater: string
  halo: string
  /** Acentos de la app (pines, clústeres, zona aproximada). */
  primary: string
  primaryContrast: string
  gold: string
}

export const MAP_PALETTES: Record<MapTheme, MapPalette> = {
  light: {
    land: '#f3f5f8',
    residential: '#eceff4',
    park: '#d9eedf',
    wood: '#cfe7d6',
    water: '#c9dcf2',
    waterway: '#a9c6ea',
    building: '#e2e6ec',
    buildingOutline: '#d3d9e2',
    roadMinor: '#ffffff',
    roadMajor: '#ffffff',
    roadCasing: '#d6dce5',
    motorway: '#fbe3b4',
    motorwayCasing: '#e7c27c',
    path: '#c3cad5',
    rail: '#c4cad4',
    boundary: '#a9b2c0',
    label: '#58616f',
    labelStrong: '#141b26',
    labelWater: '#3f6ea8',
    halo: '#ffffff',
    primary: '#28477a',
    primaryContrast: '#ffffff',
    gold: '#62b995',
  },
  dark: {
    land: '#0e131c',
    residential: '#121823',
    park: '#0f2419',
    wood: '#0d2016',
    water: '#0a1d33',
    waterway: '#173a63',
    building: '#19202b',
    buildingOutline: '#232b38',
    roadMinor: '#1e2532',
    roadMajor: '#2a3343',
    roadCasing: '#0b0f17',
    motorway: '#4a3b1d',
    motorwayCasing: '#2a2213',
    path: '#2c3442',
    rail: '#2b3240',
    boundary: '#4a5466',
    label: '#a0a9b4',
    labelStrong: '#edf0f4',
    labelWater: '#6f9bd3',
    halo: '#0a0e16',
    primary: '#8db4e7',
    primaryContrast: '#0a0e16',
    gold: '#7cd2ae',
  },
}

const NAME: TextField = ['coalesce', ['get', 'name:es'], ['get', 'name']]
const REGULAR = ['Noto Sans Regular']
const BOLD = ['Noto Sans Bold']
const ITALIC = ['Noto Sans Italic']

/** Ancho de vía que crece con el zoom (curva exponencial). */
const width = (stops: [number, number][]): LineWidth => [
  'interpolate',
  ['exponential', 1.4],
  ['zoom'],
  ...stops.flat(),
]

function layers(p: MapPalette): LayerSpecification[] {
  const src = 'openmaptiles'
  const notTunnel: Filter = ['!=', ['get', 'brunnel'], 'tunnel']
  const roadClass = (classes: string[]): Filter => [
    'all',
    ['match', ['get', 'class'], classes, true, false],
    ['!=', ['get', 'brunnel'], 'tunnel'],
  ]
  return [
    { id: 'background', type: 'background', paint: { 'background-color': p.land } },
    {
      id: 'landuse-residential',
      type: 'fill',
      source: src,
      'source-layer': 'landuse',
      minzoom: 10,
      filter: ['match', ['get', 'class'], ['residential', 'suburb', 'neighbourhood'], true, false],
      paint: { 'fill-color': p.residential },
    },
    {
      id: 'landcover-wood',
      type: 'fill',
      source: src,
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'forest', 'grass', 'farmland'], true, false],
      paint: { 'fill-color': p.wood, 'fill-opacity': 0.6 },
    },
    {
      id: 'park',
      type: 'fill',
      source: src,
      'source-layer': 'park',
      paint: { 'fill-color': p.park },
    },
    {
      id: 'water',
      type: 'fill',
      source: src,
      'source-layer': 'water',
      filter: ['!=', ['get', 'brunnel'], 'tunnel'],
      paint: { 'fill-color': p.water },
    },
    {
      id: 'waterway',
      type: 'line',
      source: src,
      'source-layer': 'waterway',
      filter: notTunnel,
      paint: {
        'line-color': p.waterway,
        'line-width': width([
          [10, 0.6],
          [18, 4],
        ]),
      },
    },
    {
      id: 'building',
      type: 'fill',
      source: src,
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'fill-color': p.building,
        'fill-outline-color': p.buildingOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1],
      },
    },
    {
      id: 'road-path',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 14,
      filter: roadClass(['path', 'track']),
      paint: {
        'line-color': p.path,
        'line-width': width([
          [14, 0.6],
          [18, 1.6],
        ]),
        'line-dasharray': [2, 1.5],
      },
    },
    {
      id: 'road-minor-casing',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 13,
      filter: roadClass(['minor', 'service']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadCasing,
        'line-width': width([
          [13, 1],
          [18, 14],
        ]),
      },
    },
    {
      id: 'road-major-casing',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 8,
      filter: roadClass(['primary', 'secondary', 'tertiary', 'trunk']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadCasing,
        'line-width': width([
          [8, 1],
          [18, 22],
        ]),
      },
    },
    {
      id: 'road-motorway-casing',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 5,
      filter: roadClass(['motorway']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.motorwayCasing,
        'line-width': width([
          [5, 1],
          [18, 26],
        ]),
      },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 13,
      filter: roadClass(['minor', 'service']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMinor,
        'line-width': width([
          [13, 0.5],
          [18, 11],
        ]),
      },
    },
    {
      id: 'road-major',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 8,
      filter: roadClass(['primary', 'secondary', 'tertiary', 'trunk']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMajor,
        'line-width': width([
          [8, 0.5],
          [18, 18],
        ]),
      },
    },
    {
      id: 'road-motorway',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 5,
      filter: roadClass(['motorway']),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.motorway,
        'line-width': width([
          [5, 0.6],
          [18, 22],
        ]),
      },
    },
    {
      id: 'rail',
      type: 'line',
      source: src,
      'source-layer': 'transportation',
      minzoom: 11,
      filter: roadClass(['rail', 'transit']),
      paint: {
        'line-color': p.rail,
        'line-width': width([
          [11, 0.8],
          [18, 3],
        ]),
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'boundary',
      type: 'line',
      source: src,
      'source-layer': 'boundary',
      filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': p.boundary, 'line-width': 1, 'line-dasharray': [3, 2] },
    },
    {
      id: 'label-water',
      type: 'symbol',
      source: src,
      'source-layer': 'water_name',
      layout: { 'text-field': NAME, 'text-font': ITALIC, 'text-size': 12 },
      paint: { 'text-color': p.labelWater, 'text-halo-color': p.halo, 'text-halo-width': 1.2 },
    },
    {
      id: 'label-road',
      type: 'symbol',
      source: src,
      'source-layer': 'transportation_name',
      minzoom: 14,
      layout: {
        'symbol-placement': 'line',
        'text-field': NAME,
        'text-font': REGULAR,
        'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 18, 13],
        'text-max-angle': 30,
      },
      paint: { 'text-color': p.label, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'label-neighbourhood',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 12,
      filter: ['match', ['get', 'class'], ['suburb', 'quarter', 'neighbourhood'], true, false],
      layout: {
        'text-field': NAME,
        'text-font': REGULAR,
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 11, 16, 14],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-max-width': 8,
      },
      paint: { 'text-color': p.label, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'label-town',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      minzoom: 8,
      filter: ['match', ['get', 'class'], ['town', 'village'], true, false],
      layout: { 'text-field': NAME, 'text-font': REGULAR, 'text-size': 13 },
      paint: { 'text-color': p.labelStrong, 'text-halo-color': p.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'label-city',
      type: 'symbol',
      source: src,
      'source-layer': 'place',
      filter: ['==', ['get', 'class'], 'city'],
      layout: {
        'text-field': NAME,
        'text-font': BOLD,
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, 12, 12, 18],
      },
      paint: { 'text-color': p.labelStrong, 'text-halo-color': p.halo, 'text-halo-width': 1.6 },
    },
  ]
}

export function buildMapStyle(theme: MapTheme): StyleSpecification {
  return {
    version: 8,
    name: `Bizzgrowth ARM ${theme}`,
    glyphs: absoluteUrl(MAP_GLYPHS_URL),
    sources: {
      openmaptiles: tileSource(),
    },
    layers: layers(MAP_PALETTES[theme]),
  }
}

/** Pares (capa, propiedad, valor) de pintura de un tema: para cambiar de tema sin recargar. */
export function themePaint(theme: MapTheme): [string, PaintName, PaintValue][] {
  const out: [string, PaintName, PaintValue][] = []
  for (const layer of layers(MAP_PALETTES[theme])) {
    const paint = 'paint' in layer && layer.paint ? layer.paint : {}
    for (const [prop, value] of Object.entries(paint))
      out.push([layer.id, prop as PaintName, value as PaintValue])
  }
  return out
}
