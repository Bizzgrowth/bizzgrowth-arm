import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ChatPanel } from '../../../src/features/monitor/chat-panel'
import { renderWithSession, stubApi } from '../settings/test-helpers'

describe('Monitor — probar el asistente', () => {
  it('envía el mensaje, muestra la respuesta con las herramientas y reinicia', async () => {
    const { calls } = stubApi({
      'POST /v1/monitor/chat': (c) => ({
        body: {
          response: `Tengo 2 opciones para "${(c.body as { message: string }).message}"`,
          media: [],
          leadId: null,
          toolsUsed: ['buscar_propiedades'],
          toolsOk: 1,
          toolsFail: 0,
          durationMs: 1200,
          historyCount: 2,
          botPaused: false,
        },
      }),
      'POST /v1/monitor/chat/reset': () => ({ body: { reset: true } }),
    })
    renderWithSession(<ChatPanel />)
    await userEvent.type(screen.getByLabelText('Mensaje de prueba'), 'Busco apartamento{Enter}')
    expect(await screen.findByText('Tengo 2 opciones para "Busco apartamento"')).toBeTruthy()
    expect(screen.getByText(/buscar_propiedades \(1 ok\)/)).toBeTruthy()
    expect(calls.find((c) => c.path === '/v1/monitor/chat')?.body).toEqual({
      message: 'Busco apartamento',
      phone: '+test_dashboard',
    })
    await userEvent.click(screen.getByRole('button', { name: 'Reiniciar' }))
    await waitFor(() => expect(screen.queryByText(/Tengo 2 opciones/)).toBeNull())
    expect(calls.some((c) => c.path === '/v1/monitor/chat/reset')).toBe(true)
  })
})
