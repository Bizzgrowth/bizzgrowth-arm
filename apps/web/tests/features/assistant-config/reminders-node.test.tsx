import { type AssistantState, defaultAssistantConfig, paginated } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import { nodeSummary } from '@/features/assistant-config/node-summary'
import { queryKeys } from '@/lib/query-keys'
import { makeState, mockViewport, tenantFixture, version } from '../../support/assistant-config'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * El nodo «Recordatorios y confirmación» tiene las horas editables en el panel (primero N h
 * antes con SÍ/NO, final M h antes de 1 a 3, margen después de agendar), con su ayuda y sus
 * límites a la vista; guardar envía solo lo cambiado.
 */

function render() {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('admin'))
  return renderWithRouter(<AssistantConfigPage tab="flow" onTabChange={() => {}} />, {
    queryClient,
  })
}

beforeEach(() => mockViewport({ wide: false }))

describe('nodo Recordatorios y confirmación', () => {
  it('resumen con las horas configuradas (por defecto solo el final, 1 h antes, con SÍ/NO)', () => {
    const c = defaultAssistantConfig()
    expect(nodeSummary(c, 'reminders')).toBe('final 1 h antes con SÍ/NO')
    c.nodes.reminders.first_reminder = true
    c.nodes.reminders.final_reminder_hours = 2
    expect(nodeSummary(c, 'reminders')).toBe('24 h antes con SÍ/NO · final 2 h antes')
    c.nodes.reminders.first_reminder = false
    c.nodes.reminders.ask_confirmation = false
    expect(nodeSummary(c, 'reminders')).toBe('final 2 h antes')
  })

  it('muestra las horas con ayuda y límites; subir el final a 3 h guarda solo ese campo', async () => {
    let state: AssistantState = makeState()
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: state }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([version(3, { isPublished: true })], 1, { page: 1, pageSize: 10 }),
      }),
      'PATCH /v1/assistant/draft/nodes/:node': () => {
        const draft = defaultAssistantConfig()
        draft.nodes.reminders.final_reminder_hours = 2
        state = makeState({ draft, revision: 5 })
        return { body: state }
      },
    })
    const user = userEvent.setup()
    render()
    const list = await screen.findByTestId('assistant-node-list')
    await user.click(within(list).getByRole('button', { name: /^Recordatorios y confirmación\./ }))

    const first = await screen.findByLabelText('Primer recordatorio: horas antes')
    const final = screen.getByLabelText('Recordatorio final: horas antes')
    const gap = screen.getByLabelText('Margen después de agendar (h)')
    expect((first as HTMLInputElement).value).toBe('24')
    expect((final as HTMLInputElement).value).toBe('1')
    expect((gap as HTMLInputElement).value).toBe('8')
    expect(screen.getByText(/4–72 h · por defecto 24/)).toBeTruthy()
    expect(screen.getByText(/1–3 h · por defecto 1/)).toBeTruthy()
    // Margen del final y el NO que no cancela solo, editables.
    expect(
      (
        screen.getByLabelText(
          'Recordatorio final: margen después de agendar (min)',
        ) as HTMLInputElement
      ).value,
    ).toBe('60')
    expect(screen.getByText(/nunca se adelanta a la noche anterior/)).toBeTruthy()
    expect(screen.getByText(/la visita sigue agendada y se avisa al asesor/)).toBeTruthy()
    expect(
      screen.getByText(/Cuántas horas antes de la visita sale el recordatorio final/),
    ).toBeTruthy()
    expect(screen.getByText(/el cliente acaba de hablar con el Empleado IA/)).toBeTruthy()
    expect(
      screen.getByText(/Si el primer recordatorio no sale, la pregunta va en el final/),
    ).toBeTruthy()
    // Los nombres de antes (horas fijas) ya no aparecen.
    expect(screen.queryByText('Recordatorio 24 h antes')).toBeNull()
    expect(screen.queryByText('Recordatorio 1 h antes')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Subir Recordatorio final: horas antes' }))
    expect((final as HTMLInputElement).value).toBe('2')
    await user.click(screen.getByRole('button', { name: 'Guardar en el borrador' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.path).toBe('/v1/assistant/draft/nodes/reminders')
    expect(patch?.body).toEqual({ expectedRevision: 4, values: { final_reminder_hours: 2 } })
  })

  it('«Valores por defecto» deja solo el final, 1 h antes', async () => {
    const draft = defaultAssistantConfig()
    draft.nodes.reminders.first_reminder = true
    draft.nodes.reminders.final_reminder_hours = 3
    const state: AssistantState = makeState({ draft })
    stubApi({
      'GET /v1/assistant': () => ({ body: state }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([version(3, { isPublished: true })], 1, { page: 1, pageSize: 10 }),
      }),
    })
    const user = userEvent.setup()
    render()
    const list = await screen.findByTestId('assistant-node-list')
    await user.click(within(list).getByRole('button', { name: /^Recordatorios y confirmación\./ }))
    const final = await screen.findByLabelText('Recordatorio final: horas antes')
    expect((final as HTMLInputElement).value).toBe('3')
    await user.click(screen.getByRole('button', { name: /Valores por defecto/ }))
    expect((final as HTMLInputElement).value).toBe('1')
  })
})
