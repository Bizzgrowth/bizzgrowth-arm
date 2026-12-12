import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CopilotWebSearchCard } from '@/features/copilot/web-search-config'
import { copilotHandlers } from '@/mocks/handlers/copilot'
import { settingsHandlers } from '@/mocks/handlers/settings'
import { renderWithRouter } from '../../support/utils'

/*
 * «Búsqueda en internet» en Configuración › Notificaciones › Copiloto del equipo: apagada por
 * defecto, tope diario con validación en vivo, uso de hoy, «sin servicio» si el servidor no tiene
 * el buscador y un solo «Guardar» por su ruta.
 */

const puts: unknown[] = []
const server = setupServer(
  http.put('*/v1/tenant/copilot/web', async ({ request }) => {
    const body = await request.json()
    puts.push(body)
    return HttpResponse.json({
      success: true,
      data: { config: body, updatedAt: new Date().toISOString(), usedToday: 3, service: true },
    })
  }),
  ...copilotHandlers,
  ...settingsHandlers,
)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const cap = () =>
  screen.getByRole('spinbutton', { name: 'Búsquedas por inmobiliaria al día' }) as HTMLInputElement

describe('Búsqueda en internet', () => {
  it('apagada por defecto, con el uso de hoy y el tope', async () => {
    await renderWithRouter(<CopilotWebSearchCard />)
    const toggle = await screen.findByRole('switch', { name: 'Permitir búsqueda en internet' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/Hoy: 3 de 30 búsquedas/)).toBeTruthy()
    expect(cap().value).toBe('30')
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
  })

  it('valida el tope y guarda el interruptor por su ruta', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<CopilotWebSearchCard />)
    await screen.findByRole('switch', { name: 'Permitir búsqueda en internet' })
    await user.clear(cap())
    await user.type(cap(), '900')
    expect(screen.getByText('Escribe un número entero entre 1 y 500.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    await user.clear(cap())
    await user.type(cap(), '12')
    await user.click(screen.getByRole('switch', { name: 'Permitir búsqueda en internet' }))
    await user.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(puts.at(-1)).toEqual({ enabled: true, tenantDaily: 12 })
  })

  it('sin buscador en el servidor muestra «Sin servicio»', async () => {
    server.use(
      http.get('*/v1/tenant/copilot/web', () =>
        HttpResponse.json({
          success: true,
          data: {
            config: { enabled: true, tenantDaily: 30 },
            updatedAt: null,
            usedToday: 0,
            service: false,
          },
        }),
      ),
    )
    await renderWithRouter(<CopilotWebSearchCard />)
    expect(await screen.findByText(/Sin servicio: el buscador del servidor/)).toBeTruthy()
  })
})
