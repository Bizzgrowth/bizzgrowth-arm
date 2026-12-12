import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { geoHandlers, mockNearby } from '@/mocks/handlers/geo'
import { AddressSearch } from '../../../src/features/maps/address-search'
import { DirectionsLinks } from '../../../src/features/maps/directions-links'
import {
  boundsOf,
  circlePolygon,
  directionsLinks,
  distanceMeters,
  formatDistance,
  isValidLatLng,
  walkingMinutes,
} from '../../../src/features/maps/geo-utils'
import { createPinElement } from '../../../src/features/maps/map-core'
import {
  absoluteUrl,
  buildMapStyle,
  isTileTemplate,
  MAP_ATTRIBUTION,
  MAP_DATA_BOUNDS,
  MAP_PALETTES,
  mapAttribution,
  navigationBounds,
  themePaint,
  tileSource,
} from '../../../src/features/maps/map-style'
import { NearbyPlaces } from '../../../src/features/maps/nearby-places'
import { PropertyLocation } from '../../../src/features/maps/property-location'
import { renderWithRouter } from '../../support/utils'

const server = setupServer(...geoHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('geo-utils', () => {
  it('formatea distancias y tiempos a pie', () => {
    expect(formatDistance(4)).toBe('10 m')
    expect(formatDistance(347)).toBe('350 m')
    expect(formatDistance(1234)).toBe('1,2 km')
    expect(walkingMinutes(400)).toBe(5)
  })

  it('el círculo de la zona aproximada tiene el radio pedido', () => {
    const center = { lat: 6.2442, lng: -75.5812 }
    const ring = circlePolygon(center, 500).geometry.coordinates[0] ?? []
    expect(ring.length).toBe(65)
    for (const [lng, lat] of ring) {
      expect(distanceMeters(center, { lat, lng })).toBeCloseTo(500, -1)
    }
  })

  it('enlaces "Cómo llegar" sin claves (Google Maps y Waze)', () => {
    const l = directionsLinks({ lat: 6.2442, lng: -75.5812 })
    expect(l.google).toBe('https://www.google.com/maps/dir/?api=1&destination=6.244200,-75.581200')
    expect(l.waze).toBe('https://waze.com/ul?ll=6.244200,-75.581200&navigate=yes')
  })

  it('límites y validación de coordenadas', () => {
    expect(boundsOf([])).toBeNull()
    expect(
      boundsOf([
        { lat: 1, lng: 2 },
        { lat: -3, lng: 5 },
      ]),
    ).toEqual([
      [2, -3],
      [5, 1],
    ])
    expect(isValidLatLng(6.2, -75.5)).toBe(true)
    expect(isValidLatLng(null, -75.5)).toBe(false)
    expect(isValidLatLng(91, 0)).toBe(false)
  })
})

describe('estilo del mapa', () => {
  it('claro y oscuro tienen las mismas capas y solo colores que MapLibre entiende', () => {
    const light = buildMapStyle('light')
    const dark = buildMapStyle('dark')
    expect(light.layers.map((l) => l.id)).toEqual(dark.layers.map((l) => l.id))
    for (const palette of Object.values(MAP_PALETTES)) {
      for (const color of Object.values(palette)) expect(color).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(JSON.stringify(light)).not.toContain('oklch')
    // Mapa propio: glifos y teselas del MISMO origen, sin servidores externos.
    expect(light.glyphs).toBe(`${location.origin}/tiles/fonts/{fontstack}/{range}.pbf`)
    // Fuente declarada en el estilo (sin TileJSON): el primer cuadro no espera un viaje extra.
    expect(light.sources.openmaptiles).toMatchObject({
      type: 'vector',
      tiles: [`${location.origin}/tiles/v/colombia/{z}/{x}/{y}.mvt`],
      maxzoom: 14,
      bounds: MAP_DATA_BOUNDS,
    })
    expect(JSON.stringify(light)).not.toContain('openfreemap')
  })

  it('fuente: plantilla propia {z}/{x}/{y} o TileJSON externo (vuelta atrás)', () => {
    expect(isTileTemplate('/tiles/v/colombia/{z}/{x}/{y}.mvt')).toBe(true)
    expect(isTileTemplate('https://tiles.openfreemap.org/planet')).toBe(false)
    expect(tileSource('/t/{z}/{x}/{y}.mvt', 'https://app.test')).toMatchObject({
      tiles: ['https://app.test/t/{z}/{x}/{y}.mvt'],
    })
    const external = tileSource('https://tiles.openfreemap.org/planet', 'https://app.test')
    expect(external).toMatchObject({ url: 'https://tiles.openfreemap.org/planet' })
    expect(external.attribution).toContain('OpenFreeMap')
    // Los marcadores de los glifos no se codifican.
    expect(absoluteUrl('/f/{fontstack}/{range}.pbf', 'https://app.test')).toBe(
      'https://app.test/f/{fontstack}/{range}.pbf',
    )
    expect(absoluteUrl('//cdn.test/x', 'https://app.test')).toBe('//cdn.test/x')
  })

  it('límites de navegación: Colombia con margen; nunca encierra un punto de fuera', () => {
    const b = navigationBounds([-75.57, 6.21])
    expect(b?.[0][0]).toBeLessThan(MAP_DATA_BOUNDS[0])
    expect(b?.[1][1]).toBeGreaterThan(MAP_DATA_BOUNDS[3])
    // San Andrés (dentro del extracto) sí; Ciudad de México no; servidor externo: sin límites.
    expect(navigationBounds([-81.7, 12.55])).toBeDefined()
    expect(navigationBounds([-99.13, 19.43])).toBeUndefined()
    expect(navigationBounds([-75.57, 6.21], 'https://tiles.openfreemap.org/planet')).toBeUndefined()
  })

  it('atribución de OpenStreetMap y OpenMapTiles (OpenFreeMap solo si se usa)', () => {
    expect(MAP_ATTRIBUTION).toContain('openstreetmap.org/copyright')
    expect(MAP_ATTRIBUTION).toContain('OpenMapTiles')
    expect(MAP_ATTRIBUTION).not.toContain('OpenFreeMap')
    expect(mapAttribution('https://tiles.openfreemap.org/planet')).toContain('OpenFreeMap')
  })

  it('cambiar de tema solo cambia pinturas (incluye el fondo)', () => {
    const paint = themePaint('dark')
    expect(paint).toContainEqual(['background', 'background-color', MAP_PALETTES.dark.land])
    expect(paint.some(([layer]) => layer === 'water')).toBe(true)
  })
})

describe('Lugares cercanos', () => {
  it('lista por distancia, filtra por categoría y activa un lugar', async () => {
    const user = userEvent.setup()
    const onActivate = vi.fn()
    await renderWithRouter(
      <NearbyPlaces
        result={mockNearby(6.2442, -75.5812)}
        loading={false}
        activeId={null}
        onActivate={onActivate}
      />,
    )
    expect(screen.getByText('Estación Estadio')).toBeTruthy()
    expect(screen.getByText('120 m')).toBeTruthy()
    // 9 lugares: se ven los 8 más cercanos y un botón para el resto.
    expect(screen.queryByText('Unicentro')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ver los 9 lugares' }))
    expect(screen.getByText('Unicentro')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Salud/ }))
    expect(screen.queryByText('Estación Estadio')).toBeNull()
    expect(screen.getByText('Clínica Las Américas')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /Clínica Las Américas/ }))
    expect(onActivate).toHaveBeenCalledWith('osm:W8')
  })

  it('si el proveedor no respondió lo dice sin romper', async () => {
    await renderWithRouter(
      <NearbyPlaces
        result={{ ...mockNearby(6, -75), items: [], available: false, source: 'none' }}
        loading={false}
        activeId={null}
        onActivate={() => {}}
      />,
    )
    expect(screen.getByText(/no están disponibles/)).toBeTruthy()
  })
})

describe('Buscador de direcciones', () => {
  it('autocompleta, se maneja con teclado y Enter no envía el formulario', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
    await renderWithRouter(
      <form onSubmit={onSubmit}>
        <AddressSearch onSelect={onSelect} />
      </form>,
    )
    const input = screen.getByRole('combobox', { name: 'Buscar dirección o lugar' })
    await user.type(input, 'medellin')
    const list = await screen.findByRole('listbox', {}, { timeout: 3000 })
    expect(within(list).getAllByRole('option')).toHaveLength(3)
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Parque Lleras' }),
      'medellin',
    )
    expect(onSubmit).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect((input as HTMLInputElement).value).toContain('Parque Lleras')
  })
})

describe('Cómo llegar', () => {
  it('abre en otra pestaña con rel seguro', async () => {
    await renderWithRouter(<DirectionsLinks to={{ lat: 6.2, lng: -75.5 }} approximate />)
    const google = screen.getByRole('link', { name: /Google Maps \(a la zona\)/ })
    expect(google.getAttribute('target')).toBe('_blank')
    expect(google.getAttribute('rel')).toContain('noopener')
    expect(screen.getByRole('link', { name: /Waze/ }).getAttribute('href')).toContain('waze.com')
  })
})

describe('ubicación del inmueble: texto, marcador y leyenda', () => {
  const address = { line: 'Calle 10 # 43-12', zone: 'Laureles', city: 'Medellín' }
  const base = { lat: 6.24, lng: -75.59, title: 'Apto' } as const

  it('público aproximado: solo barrio y ciudad con "Ubicación aproximada" (nunca la dirección)', async () => {
    await renderWithRouter(
      <PropertyLocation {...base} precision="approximate" audience="public" address={address} />,
    )
    expect(await screen.findByText('Laureles, Medellín')).toBeTruthy()
    expect(screen.getByText('Ubicación aproximada')).toBeTruthy()
    expect(screen.queryByText(/Calle 10/)).toBeNull()
    const legend = screen.getByRole('list', { name: 'Leyenda del mapa' })
    expect(within(legend).getByText('Inmueble (zona)')).toBeTruthy()
    expect(within(legend).getByText(/Zona aproximada/)).toBeTruthy()
  })

  it('público exacto e interno: dirección completa', async () => {
    const { unmount } = await renderWithRouter(
      <PropertyLocation {...base} precision="exact" audience="public" address={address} />,
    )
    expect(await screen.findByText('Calle 10 # 43-12, Laureles, Medellín')).toBeTruthy()
    unmount()
    await renderWithRouter(
      <PropertyLocation
        {...base}
        precision="approximate"
        audience="internal"
        seed="x"
        address={address}
      />,
    )
    expect(await screen.findByText('Calle 10 # 43-12, Laureles, Medellín')).toBeTruthy()
    expect(screen.getByText('Aproximada en el portal')).toBeTruthy()
  })

  it('marcador del inmueble: gota con casa o insignia de zona, con nombre accesible', () => {
    const pin = createPinElement({ label: 'Apto', pulse: true })
    expect(pin.className).toBe('inmo-pin')
    expect(pin.getAttribute('aria-label')).toBe('Apto')
    expect(pin.querySelector('.inmo-pin-house')).toBeTruthy()
    expect(pin.querySelector('.inmo-pin-pulse')).toBeTruthy()
    const area = createPinElement({ label: 'Zona', variant: 'area' })
    expect(area.className).toContain('inmo-pin-area')
    expect(area.querySelector('circle.inmo-pin-body')).toBeTruthy()
  })
})
