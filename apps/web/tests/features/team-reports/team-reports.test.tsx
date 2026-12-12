import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DemandPanel } from '@/features/team-reports/demand-panel'
import { TeamReportsSection } from '@/features/team-reports/team-reports-section'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { teamReportsHandlers } from '@/mocks/handlers/team-reports'
import { renderWithRouter } from '../../support/utils'

/*
 * Panel de los avisos al equipo: la tarjeta «Lo que piden y no hay» del tablero
 * (grupos y estado vacío) y la sección de Configuración › Notificaciones (todo apagado, encender
 * el resumen exige un destino, vista previa como mensaje de WhatsApp, oculta sin permiso).
 */

const server = setupServer(...teamReportsHandlers, ...platformAiHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('tarjeta «Lo que piden y no hay»', () => {
  it('muestra los pedidos agrupados con sus clientes', async () => {
    await renderWithRouter(<DemandPanel />)
    const region = await screen.findByRole('region', { name: 'Lo que piden y no hay' })
    expect(
      await within(region).findByText('apartamento en venta, 3+ hab., Chía, hasta $350 M'),
    ).toBeTruthy()
    expect(within(region).getByText('9')).toBeTruthy()
  })

  it('sin búsquedas fallidas: estado vacío que lo explica', async () => {
    server.use(
      http.get('*/v1/team-reports/demand', () =>
        HttpResponse.json({
          success: true,
          data: { days: 30, fewResultsMax: 2, totalSearches: 0, groups: [] },
        }),
      ),
    )
    await renderWithRouter(<DemandPanel />)
    expect(await screen.findByText(/encontró lo que pidieron tus clientes/)).toBeTruthy()
  })
})

describe('sección de configuración', () => {
  it('todo apagado; encender el resumen sin destino avisa que falta elegirlo', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<TeamReportsSection canManage />)
    const daily = await screen.findByRole('switch', { name: 'Resumen diario al equipo' })
    expect(daily.getAttribute('aria-checked')).toBe('false')
    const hot = screen.getByRole('switch', { name: 'Avisar cuando un cliente está caliente' })
    expect(hot.getAttribute('aria-checked')).toBe('false')
    await user.click(daily)
    expect(
      await screen.findByText('Elige al menos un destino para el resumen diario.'),
    ).toBeTruthy()
    expect(screen.getByText('Revisa lo marcado')).toBeTruthy()
  })

  it('la vista previa muestra los mensajes como en WhatsApp', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<TeamReportsSection canManage />)
    await user.click(await screen.findByRole('button', { name: /Ver vista previa/ }))
    expect(await screen.findByText('Resumen del día · lunes 7 de diciembre')).toBeTruthy()
    // Las *negritas* de WhatsApp se ven en negrita, sin asteriscos.
    expect(screen.getByText('Cliente caliente: Laura Gómez (ejemplo)').tagName).toBe('STRONG')
  })

  it('sin permiso de configuración no se muestra', async () => {
    const { container } = await renderWithRouter(<TeamReportsSection canManage={false} />)
    expect(container.textContent).toBe('')
  })
})
