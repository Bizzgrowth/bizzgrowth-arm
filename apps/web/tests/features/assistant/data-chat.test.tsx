import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetAssistantStore } from '../../../src/features/assistant/store'
import {
  CHAT_URL,
  fail,
  HISTORY_URL,
  historyHandlers,
  launcher,
  ok,
  questionInput,
  renderPanel,
} from '../../support/assistant'

/* Chat de datos dentro de la ventana flotante: envío, tabla, SQL, errores y conversación nueva. */

const requests: string[] = []
const server = setupServer(...historyHandlers)
beforeAll(() => {
  server.listen()
  server.events.on('request:start', ({ request }) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`)
  })
})
afterEach(() => {
  server.resetHandlers()
  requests.length = 0
})
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  resetAssistantStore()
})

async function openChat() {
  await renderPanel()
  const user = userEvent.setup()
  await user.click(launcher())
  return { user, input: await questionInput() }
}

describe('Chat de datos del asistente IA', () => {
  it('con historial vacío muestra bienvenida y sugerencias generales', async () => {
    await openChat()
    expect(await screen.findByText(/soy tu asistente de datos/i)).toBeTruthy()
    expect(screen.getByText('Hola, Ana. ¿Qué quieres saber?')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '¿Cuántos leads nuevos llegaron esta semana?' }),
    ).toBeTruthy()
  })

  it('carga el historial guardado en la API', async () => {
    server.use(
      http.get(HISTORY_URL, () =>
        ok({
          messages: [
            {
              id: '7d0a3c52-1b8e-4f7a-9a51-1f0c2b9e1a01',
              role: 'user',
              content: 'Citas de hoy',
              sqlQuery: null,
              createdAt: '2026-11-17T14:00:00Z',
            },
            {
              id: '7d0a3c52-1b8e-4f7a-9a51-1f0c2b9e1a02',
              role: 'assistant',
              content: 'Hoy hay 3 citas.',
              sqlQuery: 'SELECT 3',
              createdAt: '2026-11-17T14:00:01Z',
            },
          ],
        }),
      ),
    )
    await openChat()
    expect(await screen.findByText('Hoy hay 3 citas.')).toBeTruthy()
    expect(screen.getByText('Citas de hoy')).toBeTruthy()
    expect(screen.queryByText(/Sugerencias/)).toBeNull()
  })

  it('envía con Enter, muestra «escribiendo», la respuesta, la tabla y el SQL plegable', async () => {
    let release: () => void = () => {}
    server.use(
      http.post(CHAT_URL, async () => {
        await new Promise<void>((r) => {
          release = r
        })
        return ok({
          response: 'Llegaron 41 leads esta semana.',
          query: 'SELECT count(*) AS leads FROM leads',
          columns: ['leads'],
          rows: [{ leads: 41 }],
        })
      }),
    )
    const { user, input } = await openChat()
    await user.type(input, '¿Cuántos leads llegaron?{Enter}')
    expect(await screen.findByText('¿Cuántos leads llegaron?')).toBeTruthy()
    expect(input.value).toBe('')
    expect(screen.getByRole('status', { name: 'El asistente está escribiendo' })).toBeTruthy()

    release()
    expect(await screen.findByText('Llegaron 41 leads esta semana.')).toBeTruthy()
    expect(screen.getByText('Ver consulta SQL')).toBeTruthy()
    expect(screen.getByText('SELECT count(*) AS leads FROM leads')).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'leads' })).toBeTruthy()
    expect(screen.getByText('1 fila')).toBeTruthy()
    // La respuesta se anuncia a lectores de pantalla.
    expect(screen.getByText('Asistente: Llegaron 41 leads esta semana.')).toBeTruthy()
    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'El asistente está escribiendo' })).toBeNull(),
    )
  })

  it('Shift+Enter hace salto de línea sin enviar', async () => {
    const { user, input } = await openChat()
    await user.type(input, 'línea 1{Shift>}{Enter}{/Shift}línea 2')
    expect(input.value).toBe('línea 1\nlínea 2')
    expect(requests.some((r) => r === 'POST /api/v1/dashboard/chat')).toBe(false)
  })

  it('muestra el contador cerca del límite de 2000 caracteres', async () => {
    const { user, input } = await openChat()
    await user.click(input)
    await user.paste('a'.repeat(1700))
    expect(screen.getByText('1.700/2.000')).toBeTruthy()
  })

  it('con IA no configurada muestra el aviso y deshabilita la entrada', async () => {
    server.use(http.post(CHAT_URL, () => fail(503, 'INTEGRATION_NOT_CONFIGURED', 'No')))
    const { user, input } = await openChat()
    await user.click(
      await screen.findByRole('button', { name: 'Valor total del portafolio en venta' }),
    )
    expect(await screen.findByText('IA no configurada')).toBeTruthy()
    expect(screen.getByText('La IA no está configurada para tu inmobiliaria.')).toBeTruthy()
    expect(screen.getByText('IA sin conexión por ahora')).toBeTruthy()
    expect(input.disabled).toBe(true)
  })

  it('con límite por minuto (429) muestra el error en línea sin bloquear el chat', async () => {
    server.use(http.post(CHAT_URL, () => fail(429, 'RATE_LIMITED', 'Demasiadas')))
    const { user, input } = await openChat()
    await user.type(input, 'hola{Enter}')
    expect(
      await screen.findByText(
        'Hiciste muchas preguntas seguidas. Espera un minuto e intenta de nuevo.',
      ),
    ).toBeTruthy()
    expect(input.disabled).toBe(false)
  })

  it('«Conversación nueva» pide confirmación y borra el historial', async () => {
    server.use(
      http.post(CHAT_URL, () => ok({ response: 'Listo.', query: null, columns: [], rows: [] })),
    )
    const { user, input } = await openChat()
    const reset = screen.getByRole('button', { name: 'Conversación nueva (borra el historial)' })
    expect((reset as HTMLButtonElement).disabled).toBe(true)
    await user.type(input, 'hola{Enter}')
    expect(await screen.findByText('Listo.')).toBeTruthy()
    await user.click(reset)
    await user.click(await screen.findByRole('button', { name: 'Borrar y empezar' }))
    await waitFor(() => expect(screen.queryByText('Listo.')).toBeNull())
    expect(requests).toContain('DELETE /api/v1/dashboard/chat/history')
  })
})
