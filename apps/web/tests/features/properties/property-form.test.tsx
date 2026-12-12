import type { PropertyCreateInput } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { API_BASE } from '@/lib/env'
import { geoHandlers } from '@/mocks/handlers/geo'
import { ownerHandlers } from '@/mocks/handlers/owners'
import { propertyHandlers } from '@/mocks/handlers/properties'
import { PropertyForm } from '../../../src/features/properties/components/property-form'
import {
  diffForUpdate,
  propertyFormSchema,
  toCreateInput,
} from '../../../src/features/properties/form-schema'
import { renderWithRouter } from '../../support/utils'

let lastBody: PropertyCreateInput | null = null
const server = setupServer(
  http.post(`${API_BASE}/v1/properties`, async ({ request }) => {
    lastBody = (await request.json()) as PropertyCreateInput
    return HttpResponse.json(
      { success: false, error: { code: 'PLAN_LIMIT', message: 'Límite' } },
      { status: 402 },
    )
  }),
  ...propertyHandlers,
  ...ownerHandlers,
  ...geoHandlers,
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  lastBody = null
})
afterAll(() => server.close())

/*
 * Los textos se PEGAN (un solo evento de cambio) en vez de teclearse letra a letra: cada
 * tecla re-renderiza el formulario completo (con el mapa) y, con la máquina cargada, teclear ~60
 * letras consumía los 20 s de la prueba. Lo que se prueba es el contrato y la ciudad del buscador,
 * no el tecleo (el formato del dinero al teclear lo cubre la prueba del canon).
 */
async function pegar(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, text: string) {
  await user.click(el)
  await user.paste(text)
}

const renderForm = () =>
  renderWithRouter(
    <TooltipProvider>
      <PropertyForm />
    </TooltipProvider>,
  )

describe('Formulario de propiedad', () => {
  it('muestra los errores del contrato y de la operación al enviar vacío', async () => {
    const user = userEvent.setup()
    await renderForm()
    await user.click(screen.getByRole('button', { name: 'Crear propiedad' }))
    expect(await screen.findByText('El título debe tener al menos 5 caracteres')).toBeTruthy()
    expect(screen.getByText('La ciudad debe tener al menos 2 caracteres')).toBeTruthy()
    expect(screen.getByText('El departamento debe tener al menos 2 caracteres')).toBeTruthy()
    expect(screen.getByText('Ingresa el precio de venta')).toBeTruthy()
    expect(screen.getByLabelText('Título').getAttribute('aria-invalid')).toBe('true')
    expect(lastBody).toBeNull()
  })

  it('en arriendo exige el canon y formatea el dinero con miles (P-3)', async () => {
    const user = userEvent.setup()
    await renderForm()
    await user.click(screen.getByRole('radio', { name: 'Arriendo' }))
    await user.click(screen.getByRole('button', { name: 'Crear propiedad' }))
    expect(await screen.findByText('Ingresa el canon de arriendo')).toBeTruthy()
    expect(screen.queryByText('Ingresa el precio de venta')).toBeNull()

    const canon = screen.getByLabelText('Canon de arriendo') as HTMLInputElement
    await user.type(canon, '2300000')
    expect(canon.value).toBe('2.300.000')
    await waitFor(() => expect(screen.queryByText('Ingresa el canon de arriendo')).toBeNull())
  })

  // Escribe en muchos campos: sin retardo artificial entre teclas y con margen bajo carga (la
  // suite completa corre en paralelo y el límite de 5 s por defecto fallaba de forma intermitente).
  it('con datos válidos envía el contrato normalizado', { timeout: 20_000 }, async () => {
    const user = userEvent.setup({ delay: null })
    await renderForm()
    await pegar(user, screen.getByLabelText('Título'), 'Apartamento en Laureles')
    await user.type(screen.getByLabelText('Precio de venta'), '560000000')
    await pegar(user, screen.getByLabelText('Ciudad'), 'Medellín')
    await pegar(user, screen.getByLabelText('Departamento'), 'Antioquia')
    await pegar(user, screen.getByLabelText('Zona o barrio'), 'Laureles')
    // Depósitos (cuarto útil) junto a parqueaderos.
    const storage = screen.getByLabelText('Depósitos') as HTMLInputElement
    expect(storage.value).toBe('0')
    await user.clear(storage)
    await user.type(storage, '1')
    await user.click(screen.getByRole('button', { name: 'Crear propiedad' }))
    await waitFor(() => expect(lastBody).not.toBeNull())
    expect(lastBody).toMatchObject({
      title: 'Apartamento en Laureles',
      price: 560_000_000,
      operationType: 'sale',
      isForSale: true,
      isForRent: false,
      city: 'Medellín',
      zone: 'Laureles',
      currency: 'COP',
      parkingSpots: 0,
      storageRooms: 1,
    })
  })

  it('«Depósitos» va junto a «Parqueaderos» y explica que es un cuarto útil', async () => {
    await renderForm()
    const inputs = [...document.querySelectorAll<HTMLInputElement>('#caracteristicas input')]
    const ids = inputs.map((i) => i.id)
    const parking = (screen.getByLabelText('Parqueaderos') as HTMLInputElement).id
    const storage = screen.getByLabelText('Depósitos') as HTMLInputElement
    expect(ids.indexOf(storage.id)).toBe(ids.indexOf(parking) + 1)
    expect(storage.getAttribute('min')).toBe('0')
    expect(storage.getAttribute('max')).toBe('100')
    expect(screen.getByText('Cuartos útiles')).toBeTruthy()
  })

  it('el mapa busca en la ciudad del formulario y la dirección se guarda tal cual', {
    timeout: 20_000,
  }, async () => {
    const searches: URLSearchParams[] = []
    const area = {
      name: 'Chía',
      state: 'Cundinamarca',
      lat: 4.91728,
      lng: -74.02558,
      bbox: [-74.0805, 4.8734, -73.98502, 4.99802],
    }
    server.use(
      http.get(`${API_BASE}/v1/geo/area`, () =>
        HttpResponse.json({ success: true, data: { area, available: true, source: 'cache' } }),
      ),
      http.get(`${API_BASE}/v1/geo/search`, ({ request }) => {
        searches.push(new URL(request.url).searchParams)
        const place = {
          id: 'cruce:x',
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
        return HttpResponse.json({
          success: true,
          data: { items: [place], area, available: true, source: 'provider' },
        })
      }),
    )
    const user = userEvent.setup({ delay: null })
    await renderForm()
    await pegar(user, screen.getByLabelText('Ciudad'), 'Chía')
    await pegar(user, screen.getByLabelText('Departamento'), 'Cundinamarca')
    await pegar(
      user,
      screen.getByRole('combobox', { name: 'Buscar dirección o lugar' }),
      'Calle 7 #3A-2 a 3A-104',
    )
    // Plazos holgados: la búsqueda va con espera (debounce) y con la suite completa la máquina
    // va cargada (antes fallaba solo ahí, con 3 s / 1 s).
    await screen.findByText('Cruce aproximado', {}, { timeout: 10_000 })
    await user.keyboard('{Enter}')
    await waitFor(
      () =>
        expect((screen.getByLabelText('Dirección') as HTMLInputElement).value).toBe(
          'Calle 7 #3A-2 a 3A-104',
        ),
      { timeout: 5000 },
    )
    expect(searches.at(-1)?.get('city')).toBe('Chía')
    expect(searches.at(-1)?.get('state')).toBe('Cundinamarca')
    expect(screen.getByText(/arrastra el pin hasta el edificio exacto/)).toBeTruthy()
    // La zona se completa con el barrio de OSM; la ciudad escrita no se toca.
    expect((screen.getByLabelText('Zona o barrio') as HTMLInputElement).value).toBe('Canelón')
    expect((screen.getByLabelText('Ciudad') as HTMLInputElement).value).toBe('Chía')
  })
})

describe('form-schema', () => {
  const base = propertyFormSchema.parse({
    title: 'Casa de prueba',
    propertyType: 'house',
    operationType: 'sale',
    price: 100,
    city: 'Cali',
    state: 'Valle',
  })

  it('el PATCH solo lleva los campos cambiados', () => {
    const before = toCreateInput(base)
    const after = toCreateInput({ ...base, price: 200, amenities: ['pool'] })
    expect(diffForUpdate(before, after)).toEqual({ price: 200, amenities: ['pool'] })
  })

  it('depósitos en 0 por defecto; el PATCH lleva solo el cambio', () => {
    expect(base.storageRooms).toBe(0)
    const before = toCreateInput(base)
    expect(diffForUpdate(before, toCreateInput({ ...base, storageRooms: 1 }))).toEqual({
      storageRooms: 1,
    })
  })

  it('la operación principal siempre queda marcada', () => {
    const rent = toCreateInput({ ...base, operationType: 'rent', rentPrice: 5 })
    expect(rent).toMatchObject({ isForRent: true, isForSale: false })
  })
})
