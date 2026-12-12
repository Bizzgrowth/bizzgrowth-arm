import { paginated } from '@inmobiliaria/contracts'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import { queryKeys } from '@/lib/query-keys'
import {
  makeState,
  mockViewport,
  tenantFixture,
  testChatResult,
  version,
} from '../../support/assistant-config'
import { FakeEventSource } from '../../support/fake-event-source'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * Chat de prueba del módulo Empleado IA con el MISMO indicador y la MISMA traza de la
 * Bandeja: «pensando…» con el paso en vivo (`assistant.test_activity`, solo los de quien prueba),
 * la traza plegada bajo la respuesta (se abre y se pliega) y «Decidió no responder».
 */

const ME = 'u1'

beforeEach(() => {
  mockViewport({ wide: false })
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})

function setup(result = testChatResult('Tengo 2 opciones en Laureles')) {
  const api = stubApi({
    'GET /v1/assistant': () => ({ body: makeState() }),
    'GET /v1/tenant': () => ({ body: tenantFixture() }),
    'GET /v1/assistant/versions': () => ({
      body: paginated([version(3, { isPublished: true })], 1, { page: 1, pageSize: 10 }),
    }),
    'POST /v1/assistant/test-chat': () => ({ body: result }),
  })
  // La respuesta tarda lo que la prueba decida (mientras, se ve el progreso en vivo).
  let release = () => {}
  const gate = new Promise<void>((r) => {
    release = r
  })
  const real = api.fetchMock.getMockImplementation()
  api.fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/assistant/test-chat')) await gate
    return real ? real(input, init) : Response.error()
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('admin'))
  renderWithRouter(<AssistantConfigPage tab="test" onTabChange={() => {}} />, { queryClient })
  return { release }
}

const progress = (data: Record<string, unknown>) =>
  act(() => {
    for (const s of FakeEventSource.live()) s.emitEvent('assistant.test_activity', data)
  })

describe('Asistente › Probar', () => {
  it('en vivo: pensando → el paso → escribiendo; los de otra persona no; luego la traza plegada', async () => {
    const { release } = setup()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Mensaje de prueba'), 'Busco apartamento{Enter}')
    const status = await screen.findByRole('status')
    expect(status.textContent).toContain('Empleado IA está pensando')
    progress({ userId: ME, state: 'thinking', step: 'search_properties' })
    expect(screen.getByRole('status').textContent).toContain('está buscando propiedades')
    // Otro administrador probando a la vez: no se mezcla.
    progress({ userId: 'otra-persona', state: 'thinking', step: 'book_appointment' })
    expect(screen.getByRole('status').textContent).toContain('está buscando propiedades')
    progress({ userId: ME, state: 'composing' })
    expect(screen.getByRole('status').textContent).toContain('está escribiendo')

    await act(async () => release())
    expect(await screen.findByText('Tengo 2 opciones en Laureles')).toBeTruthy()
    expect(screen.queryByText(/Empleado IA está/)).toBeNull()
    const chat = screen.getByRole('region', { name: 'Chat de prueba' })
    const fold = within(chat).getByRole('button', { name: /Pensó 2 s · 1 paso/ })
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    await user.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    expect(within(chat).getByText('zona: Laureles · 2 resultados')).toBeTruthy()
    expect(within(chat).getByText(/miro el catálogo antes de responder/)).toBeTruthy()
    await user.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(within(chat).queryByText('zona: Laureles · 2 resultados')).toBeNull()
  })

  it('sin respuesta: «Decidió no responder» con el porqué', async () => {
    const base = testChatResult('Gracias por escribirnos, un asesor te contactará.')
    const { release } = setup({
      ...base,
      turnTrace: {
        ...base.turnTrace,
        outcome: 'no_reply',
        reason: 'Decidió no responder y pausaría la conversación para que la atienda una persona.',
        steps: [],
        reasoning: null,
      },
    })
    release()
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Mensaje de prueba'), '¿Eres un bot?{Enter}')
    const fold = await screen.findByRole('button', { name: /Decidió no responder/ })
    await user.click(fold)
    expect(
      screen.getByText(/pausaría la conversación para que la atienda una persona/),
    ).toBeTruthy()
  })
})
