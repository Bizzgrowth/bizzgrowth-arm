import type { GeoArea, GeoPlace, LocationPrecision } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { useState } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '@/lib/env'
import { AddressSearch } from '../../../src/features/maps/address-search'
import { precisionNotice } from '../../../src/features/maps/geo-precision'
import { LocationPicker } from '../../../src/features/maps/location-picker'
import { renderWithRouter } from '../../support/utils'

/*
 * El buscador del mapa usa la ciudad del formulario y, si no encuentra la dirección,
 * ofrece el centro de ESA ciudad (nunca Medellín) y lo dice claramente.
 */

const CAJICA: GeoArea = {
  name: 'Chía',
  state: 'Cundinamarca',
  lat: 4.91728,
  lng: -74.02558,
  bbox: [-74.0805, 4.8734, -73.98502, 4.99802],
}

const CRUCE: GeoPlace = {
  id: 'cruce:calle7#3a-2a3a-104:Chía',
  name: 'Calle 7 #3A-2 a 3A-104',
  label: 'Calle 7 #3A-2 a 3A-104, Canelón, Chía, Cundinamarca',
  street: 'Calle 7',
  houseNumber: '# 3A-2 a 3A-104',
  neighbourhood: 'Canelón',
  city: 'Chía',
  state: 'Cundinamarca',
  country: 'Colombia',
  countryCode: 'co',
  lat: 4.921832,
  lng: -74.023824,
  precision: 'cruce',
  cross: 'Carrera 3A',
}

const searches: URLSearchParams[] = []
const areas: URLSearchParams[] = []
let searchItems: GeoPlace[] = []

const server = setupServer(
  http.get(`${API_BASE}/v1/geo/search`, ({ request }) => {
    searches.push(new URL(request.url).searchParams)
    return HttpResponse.json({
      success: true,
      data: { items: searchItems, area: CAJICA, available: true, source: 'provider' },
    })
  }),
  http.get(`${API_BASE}/v1/geo/area`, ({ request }) => {
    areas.push(new URL(request.url).searchParams)
    return HttpResponse.json({
      success: true,
      data: { area: CAJICA, available: true, source: 'provider' },
    })
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  searches.length = 0
  areas.length = 0
  searchItems = []
})
afterAll(() => server.close())

function Picker({ onAddress }: { onAddress?: (p: GeoPlace, typed?: string) => void }) {
  const [pos, setPos] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null,
  })
  const [precision, setPrecision] = useState<LocationPrecision>('approximate')
  return (
    <LocationPicker
      lat={pos.lat}
      lng={pos.lng}
      precision={precision}
      city="Chía"
      state="Cundinamarca"
      onChange={(lat, lng) => setPos({ lat, lng })}
      onPrecisionChange={setPrecision}
      onAddress={onAddress}
    />
  )
}

describe('buscador restringido a la ciudad del formulario', () => {
  it('envía ciudad y departamento; sin resultados ofrece el centro de Chía', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    await renderWithRouter(<AddressSearch city="Chía" state="Cundinamarca" onSelect={onSelect} />)
    const input = screen.getByRole('combobox', { name: 'Buscar dirección o lugar' })
    expect(input.getAttribute('placeholder')).toContain('en Chía')
    await user.type(input, 'Calle 7 #3A-2 a 3A-104')
    const list = await screen.findByRole('listbox', {}, { timeout: 3000 })
    expect(
      (await screen.findAllByText(/No encontramos esa dirección exacta en Chía/)).length,
    ).toBeGreaterThan(0)
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]?.textContent).toContain('Ubicar el centro de Chía')
    const last = searches.at(-1)
    expect(last?.get('city')).toBe('Chía')
    expect(last?.get('state')).toBe('Cundinamarca')
    expect(last?.get('lat')).toBeNull()
    await user.keyboard('{Enter}')
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        precision: 'ciudad',
        city: 'Chía',
        lat: 4.91728,
        lng: -74.02558,
      }),
      'Calle 7 #3A-2 a 3A-104',
    )
  })

  it('un cruce aproximado se marca en la lista', async () => {
    searchItems = [CRUCE]
    const user = userEvent.setup()
    await renderWithRouter(<AddressSearch city="Chía" onSelect={vi.fn()} />)
    await user.type(screen.getByRole('combobox'), 'Calle 7 #3A-2')
    const list = await screen.findByRole('listbox', {}, { timeout: 3000 })
    await waitFor(() => expect(within(list).getByText('Cruce aproximado')).toBeTruthy())
  })

  // Enter en el MISMO instante en que aparece la lista (antes de que React corra los
  // efectos) debe elegir el primer resultado. Antes el resaltado lo fijaba un efecto y ese Enter
  // no hacía nada: la causa de la intermitencia de property-form con la máquina cargada.
  it('Enter justo al aparecer los resultados elige el primero', async () => {
    searchItems = [CRUCE]
    const onSelect = vi.fn()
    const user = userEvent.setup()
    await renderWithRouter(<AddressSearch city="Chía" onSelect={onSelect} />)
    const input = screen.getByRole('combobox')
    await user.type(input, 'Calle 7 #3A-2')
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const previous = env.IS_REACT_ACT_ENVIRONMENT
    // Sin act(): React programa los efectos pasivos como en el navegador (tarea aparte).
    env.IS_REACT_ACT_ENVIRONMENT = false
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[role="option"]')) return
      observer.disconnect()
      // Microtarea: después del commit que pintó la lista y ANTES de sus efectos.
      queueMicrotask(() =>
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
      )
    })
    try {
      observer.observe(document.body, { childList: true, subtree: true })
      await waitFor(() => expect(onSelect).toHaveBeenCalled(), { timeout: 3000 })
    } finally {
      observer.disconnect()
      env.IS_REACT_ACT_ENVIRONMENT = previous
    }
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ precision: 'cruce' }),
      'Calle 7 #3A-2',
    )
  })
})

describe('selector de ubicación', () => {
  it('abre en el municipio del formulario (consulta /geo/area con la ciudad)', async () => {
    await renderWithRouter(<Picker />)
    await waitFor(() => expect(areas.at(-1)?.get('city')).toBe('Chía'))
    expect(areas.at(-1)?.get('state')).toBe('Cundinamarca')
  })

  it('sin la dirección exacta: pin en el centro de Chía y aviso claro', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<Picker />)
    await user.type(screen.getByRole('combobox'), 'Calle 7 #3A-2 a 3A-104')
    await screen.findByText(/Ubicar el centro de Chía/, {}, { timeout: 3000 })
    await user.keyboard('{Enter}')
    expect(
      await screen.findByText(
        'No encontramos esa dirección exacta en Chía; ubicamos el centro de Chía: arrastra el pin hasta el edificio.',
      ),
    ).toBeTruthy()
    expect(screen.getByText('4.91728, -74.02558')).toBeTruthy()
    expect(screen.getByText('Arrastra el pin para ajustar')).toBeTruthy()
  })

  it('cruce aproximado: aviso con las dos vías y la dirección escrita para el formulario', async () => {
    searchItems = [CRUCE]
    const onAddress = vi.fn()
    const user = userEvent.setup()
    await renderWithRouter(<Picker onAddress={onAddress} />)
    await user.type(screen.getByRole('combobox'), 'Calle 7 #3A-2 a 3A-104')
    await screen.findByText('Cruce aproximado', {}, { timeout: 3000 })
    await user.keyboard('{Enter}')
    expect(
      await screen.findByText(
        'Ubicamos el cruce aproximado de Calle 7 con Carrera 3A en Chía: arrastra el pin hasta el edificio exacto.',
      ),
    ).toBeTruthy()
    expect(onAddress).toHaveBeenCalledWith(
      expect.objectContaining({ precision: 'cruce' }),
      'Calle 7 #3A-2 a 3A-104',
    )
  })

  it('textos de precisión', () => {
    expect(precisionNotice({ ...CRUCE, precision: 'via' })).toBe(
      'Encontramos la Calle 7 en Chía, pero no su cruce con la Carrera 3A: arrastra el pin hasta el edificio.',
    )
    expect(precisionNotice({ ...CRUCE, precision: undefined })).toBeNull()
  })
})
