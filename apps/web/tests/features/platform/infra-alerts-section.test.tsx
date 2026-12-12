import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { InfraAlertsSection } from '@/features/platform/ai/infra-alerts-section'
import { API_BASE } from '@/lib/env'
import { platformHandlers } from '@/mocks/handlers/platform'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/*
 * Consola › IA › Avisos del servidor: estado de la vigilancia, avisos abiertos, umbrales
 * editables (con los valores por defecto a la vista y límites validados), encendido y prueba.
 * Con los mocks de la consola (contratos reales).
 */

const tests: number[] = []
const server = setupServer(
  http.post(`${API_BASE}/platform/infra/alerts/test`, () => {
    tests.push(1)
    return HttpResponse.json({ success: true, data: { targets: 1, sent: 1 } })
  }),
  ...platformAiHandlers,
  ...platformHandlers,
)
const ROOT = '0b7c9e1a-3d5f-4a2c-8e6b-9f1d3a5c7e90'

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({ sessionUserId: ROOT, users: [{ id: ROOT, platformAdmin: true }] }),
  )
})

describe('consola › IA › avisos del servidor', () => {
  it('muestra la última revisión, el aviso abierto y los umbrales con su valor por defecto', async () => {
    await renderWithRouter(<InfraAlertsSection />)
    expect(await screen.findByText('Avisos del servidor')).toBeTruthy()
    expect(await screen.findByText(/Última revisión/)).toBeTruthy()
    expect(screen.getByText(/Respaldo externo sin configurar/)).toBeTruthy()
    expect(screen.getByText('Atención')).toBeTruthy()
    const disk = screen.getByLabelText(/Disco lleno/) as HTMLInputElement
    expect(disk.value).toBe('85')
    expect(screen.getAllByText(/Por defecto: 85\./).length).toBeGreaterThan(0)
  })

  it('valida el rango, guarda el umbral nuevo y lo aplica', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<InfraAlertsSection />)
    const disk = (await screen.findByLabelText(/Disco lleno/)) as HTMLInputElement
    const save = screen.getByRole('button', { name: 'Guardar umbrales' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.clear(disk)
    await user.type(disk, '20')
    expect(await screen.findByText('Entre 50 y 99')).toBeTruthy()
    expect(save.disabled).toBe(true)
    await user.clear(disk)
    await user.type(disk, '92')
    expect(save.disabled).toBe(false)
    await user.click(save)
    await waitFor(() => expect(save.disabled).toBe(true))
    expect((screen.getByLabelText(/Disco lleno/) as HTMLInputElement).value).toBe('92')
  })

  it('apaga los avisos y envía una prueba a los destinos con el tema Servidor', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<InfraAlertsSection />)
    const sw = await screen.findByRole('switch')
    expect(sw.getAttribute('aria-checked')).toBe('true')
    await user.click(sw)
    await waitFor(() =>
      expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'),
    )
    expect(screen.getByText('Avisos apagados')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Enviar aviso de prueba' }))
    await waitFor(() => expect(tests).toHaveLength(1))
  })
})
