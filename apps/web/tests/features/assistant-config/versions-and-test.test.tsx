import { defaultAssistantConfig, paginated } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import type { AssistantTab } from '@/features/assistant-config/tabs'
import { queryKeys } from '@/lib/query-keys'
import {
  makeState,
  mockViewport,
  tenantFixture,
  testChatResult,
  version,
} from '../../support/assistant-config'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * Versiones (autor, nota, diferencias legibles y restaurar publicando) y el chat
 * de prueba (configuración elegida, aviso de privacidad, traza en lenguaje simple y reinicio).
 */

function render(tab: AssistantTab) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('admin'))
  return renderWithRouter(<AssistantConfigPage tab={tab} onTabChange={() => {}} />, { queryClient })
}

const v3 = version(3, { isPublished: true, note: 'Saludo de Sofi' })
const v2 = version(2, { note: 'Visitas de 45 minutos' })

beforeEach(() => mockViewport({ wide: false }))

describe('Asistente › Versiones', () => {
  it('lista autor, fecha y nota; compara con la publicada y restaura publicando con nota', async () => {
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: makeState() }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([v3, v2], 2, { page: 1, pageSize: 10 }),
      }),
      'GET /v1/assistant/versions/:id': (c) => {
        const isV2 = c.path.endsWith(v2.id)
        return {
          body: {
            ...(isV2 ? v2 : v3),
            config: defaultAssistantConfig(),
            against: isV2 ? { id: v3.id, number: 3 } : { id: v2.id, number: 2 },
            diff: isV2
              ? [
                  {
                    node: 'scheduling',
                    field: 'duration_minutes',
                    path: 'nodes.scheduling.duration_minutes',
                    label: 'Duración de la visita (min)',
                    before: 60,
                    after: 45,
                  },
                  {
                    node: 'escalation',
                    field: 'reasons',
                    path: 'nodes.escalation.reasons',
                    label: 'Motivos de escalación',
                    before: ['asks_for_human', 'complaint', 'negotiation'],
                    after: ['asks_for_human', 'complaint', 'negotiation', 'financing'],
                  },
                ]
              : [],
          },
        }
      },
      'POST /v1/assistant/versions/:id/restore': () => ({
        body: makeState({ publishedNumber: 4 }),
      }),
    })
    const user = userEvent.setup()
    render('versions')
    const row = await screen.findByRole('button', { name: /Versión 2.*Visitas de 45 minutos/ })
    expect(screen.getByRole('button', { name: /Versión 3.*En uso.*Saludo de Sofi/ })).toBeTruthy()
    expect(row.textContent).toContain('Laura Restrepo')
    await user.click(row)
    const detail = await screen.findByRole('region', { name: 'Versión 2' })
    expect(
      await within(detail).findByText('Qué cambiaría al volver a ella (frente a la v3 en uso)'),
    ).toBeTruthy()
    expect(within(detail).getByText('Agendamiento de visitas')).toBeTruthy()
    expect(within(detail).getByText('60 min')).toBeTruthy()
    expect(within(detail).getByText('45 min')).toBeTruthy()
    expect(within(detail).getByText('+ Financiación o crédito')).toBeTruthy()
    expect(api.calls.some((c) => c.path === `/v1/assistant/versions/${v2.id}`)).toBe(true)

    await user.click(within(detail).getByRole('button', { name: 'Volver a esta versión' }))
    const dialog = await screen.findByRole('dialog', { name: 'Volver a la versión 2' })
    expect((within(dialog).getByLabelText('Nota de la versión') as HTMLTextAreaElement).value).toBe(
      'Volver a la versión 2',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Publicar esta versión' }))
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/restore'))?.body).toEqual({
        expectedRevision: 4,
        mode: 'publish',
        note: 'Volver a la versión 2',
      }),
    )
  })

  it('«Llevar al borrador» restaura sin nota y sin publicar', async () => {
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: makeState() }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([v3, v2], 2, { page: 1, pageSize: 10 }),
      }),
      'GET /v1/assistant/versions/:id': () => ({
        body: { ...v2, config: defaultAssistantConfig(), against: null, diff: [] },
      }),
      'POST /v1/assistant/versions/:id/restore': () => ({ body: makeState() }),
    })
    const user = userEvent.setup()
    render('versions')
    await user.click(await screen.findByRole('button', { name: /Versión 2/ }))
    await user.click(await screen.findByRole('button', { name: 'Llevar al borrador' }))
    const dialog = await screen.findByRole('dialog', { name: 'Llevar la versión 2 al borrador' })
    expect(within(dialog).queryByLabelText('Nota de la versión')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Llevar al borrador' }))
    await waitFor(() =>
      expect(
        api.calls.find((c) => c.path === `/v1/assistant/versions/${v2.id}/restore`)?.body,
      ).toEqual({
        expectedRevision: 4,
        mode: 'draft',
      }),
    )
  })
})

describe('Asistente › Probar', () => {
  it('conversa con el borrador, muestra el aviso de privacidad y la traza, y reinicia', async () => {
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: makeState() }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': () => ({
        body: paginated([v3, v2], 2, { page: 1, pageSize: 10 }),
      }),
      'POST /v1/assistant/test-chat': () => ({
        body: testChatResult('Tengo 2 opciones en Laureles'),
      }),
      'POST /v1/assistant/test-chat/reset': () => ({ body: { reset: true } }),
    })
    const user = userEvent.setup()
    render('test')
    await user.type(await screen.findByLabelText('Mensaje de prueba'), 'Busco apartamento{Enter}')
    expect(await screen.findByText('Tengo 2 opciones en Laureles')).toBeTruthy()
    expect(screen.getByText('Aviso de privacidad de prueba')).toBeTruthy()
    expect(api.calls.find((c) => c.path === '/v1/assistant/test-chat')?.body).toEqual({
      message: 'Busco apartamento',
      config: 'draft',
    })
    const trace = screen.getByTestId('test-trace')
    expect(within(trace).getByText('Buscó propiedades')).toBeTruthy()
    expect(
      within(trace).getByText(/2 fragmentos \(parecido máximo 71 %\) de Requisitos\.pdf/),
    ).toBeTruthy()
    expect(within(trace).getByText(/Ocultó 1 dato privado \(teléfonos\)/)).toBeTruthy()
    expect(within(trace).getByText('No pasaría a un asesor')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Reiniciar la conversación' }))
    await waitFor(() => expect(screen.queryByText('Tengo 2 opciones en Laureles')).toBeNull())
    expect(api.calls.some((c) => c.path === '/v1/assistant/test-chat/reset')).toBe(true)
  })
})
