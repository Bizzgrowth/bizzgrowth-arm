import { type AssistantState, defaultAssistantConfig, paginated } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { AssistantConfigPage } from '@/features/assistant-config/assistant-config-page'
import { queryKeys } from '@/lib/query-keys'
import { makeState, mockViewport, tenantFixture, version } from '../../support/assistant-config'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { stubApi } from '../settings/test-helpers'

/*
 * módulo Asistente: lista de nodos en el celular, editar un nodo y guardarlo
 * en el borrador (solo lo que cambió + la revisión), conflicto 409 con «Recargar», y publicar
 * con nota obligatoria mostrando las diferencias con la publicada.
 */

function render(tab: 'flow' | 'test' | 'versions' | 'usage' = 'flow') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('admin'))
  return renderWithRouter(<AssistantConfigPage tab={tab} onTabChange={() => {}} />, { queryClient })
}

const versionsPage = () => ({
  body: paginated([version(3, { isPublished: true }), version(2)], 2, { page: 1, pageSize: 10 }),
})

beforeEach(() => mockViewport({ wide: false }))

describe('Asistente › Flujo (vista de lista)', () => {
  it('muestra los 11 pasos con su estado y resumen; editar y guardar envía solo lo cambiado', async () => {
    let state: AssistantState = makeState()
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: state }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': versionsPage,
      'PATCH /v1/assistant/draft/nodes/:node': () => {
        const draft = defaultAssistantConfig()
        draft.nodes.scheduling.duration_minutes = 75
        state = makeState({ draft, revision: 5 })
        return { body: state }
      },
    })
    const user = userEvent.setup()
    render()
    const list = await screen.findByTestId('assistant-node-list')
    expect(within(list).getAllByRole('button')).toHaveLength(11)
    const scheduling = within(list).getByRole('button', {
      name: /^Agendamiento de visitas\. Activo\./,
    })
    expect(scheduling.textContent).toContain('Visitas de 60 min')
    expect(screen.getByText('Sin cambios pendientes')).toBeTruthy()

    await user.click(scheduling)
    const duration = await screen.findByLabelText('Duración de la visita (min)')
    expect((duration as HTMLInputElement).value).toBe('60')
    // Límites del esquema a la vista.
    expect(screen.getByText(/30–120 min · por defecto 60/)).toBeTruthy()
    // Garantías fijas en solo lectura.
    expect(screen.getByText('Garantías que no se pueden cambiar')).toBeTruthy()
    expect(screen.getByText('La base de datos impide dos citas en el mismo cupo.')).toBeTruthy()

    await user.clear(duration)
    await user.type(duration, '200')
    await user.click(screen.getByRole('button', { name: 'Guardar en el borrador' }))
    expect(await screen.findByText('Máximo 120')).toBeTruthy()
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)

    await user.clear(duration)
    await user.type(duration, '75')
    await user.click(screen.getByRole('button', { name: 'Guardar en el borrador' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.path).toBe('/v1/assistant/draft/nodes/scheduling')
    expect(patch?.body).toEqual({ expectedRevision: 4, values: { duration_minutes: 75 } })
    // El panel se cierra y la tarjeta muestra el cambio sin publicar.
    await waitFor(() => expect(screen.queryByLabelText('Duración de la visita (min)')).toBeNull())
    expect(await screen.findByText('1 paso con cambios sin publicar')).toBeTruthy()
    expect(
      within(list).getByRole('button', {
        name: /^Agendamiento de visitas\. Activo, con cambios sin publicar/,
      }),
    ).toBeTruthy()
  })

  it('un nodo opcional se apaga desde su panel; los obligatorios muestran «Fijo»', async () => {
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: makeState() }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': versionsPage,
      'PATCH /v1/assistant/draft/nodes/:node': () => ({ body: makeState({ revision: 5 }) }),
    })
    const user = userEvent.setup()
    render()
    await user.click(await screen.findByRole('button', { name: /^Bienvenida y presentación\./ }))
    expect(await screen.findByText('Obligatorio: el Empleado IA siempre lo usa.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cerrar' }))
    await user.click(await screen.findByRole('button', { name: /^Conocimiento\./ }))
    await user.click(await screen.findByRole('switch', { name: 'Paso activo' }))
    await user.click(screen.getByRole('button', { name: 'Guardar en el borrador' }))
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        expectedRevision: 4,
        values: { enabled: false },
      }),
    )
  })

  it('409: otra persona guardó antes → aviso con «Recargar» que trae lo último', async () => {
    let reads = 0
    const api = stubApi({
      'GET /v1/assistant': () => {
        reads++
        if (reads === 1) return { body: makeState() }
        const draft = defaultAssistantConfig()
        draft.nodes.search.max_properties = 5
        return { body: makeState({ draft, revision: 9 }) }
      },
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': versionsPage,
      'PATCH /v1/assistant/draft/nodes/:node': () => ({
        status: 409,
        body: {
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'Otra persona guardó cambios en el Empleado IA; recarga para verlos',
            details: { reason: 'DRAFT_CONFLICT' },
          },
        },
      }),
    })
    const user = userEvent.setup()
    render()
    await user.click(await screen.findByRole('button', { name: /^Búsqueda y presentación\./ }))
    await user.click(await screen.findByRole('button', { name: 'Subir Propiedades por respuesta' }))
    await user.click(screen.getByRole('button', { name: 'Guardar en el borrador' }))
    expect(
      await screen.findByText('Otra persona guardó cambios en el Empleado IA mientras editabas.'),
    ).toBeTruthy()
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      expectedRevision: 4,
      values: { max_properties: 4 },
    })
    await user.click(screen.getByRole('button', { name: 'Recargar' }))
    await waitFor(() =>
      expect((screen.getByLabelText('Propiedades por respuesta') as HTMLInputElement).value).toBe(
        '5',
      ),
    )
    expect(
      screen.queryByText('Otra persona guardó cambios en el Empleado IA mientras editabas.'),
    ).toBeNull()
  })
})

describe('Asistente › Publicar', () => {
  it('pide la nota, muestra qué cambia y publica con la revisión del borrador', async () => {
    const draft = defaultAssistantConfig()
    draft.nodes.search.max_properties = 2
    const published = defaultAssistantConfig()
    const state = makeState({ draft, published })
    const api = stubApi({
      'GET /v1/assistant': () => ({ body: state }),
      'GET /v1/tenant': () => ({ body: tenantFixture() }),
      'GET /v1/assistant/versions': versionsPage,
      'GET /v1/assistant/versions/:id': () => ({
        body: { ...version(3, { isPublished: true }), config: published, against: null, diff: [] },
      }),
      'POST /v1/assistant/publish': () => ({
        body: { ...makeState({ draft, published: draft, publishedNumber: 4 }) },
      }),
    })
    const user = userEvent.setup()
    render()
    expect(await screen.findByText('1 paso con cambios sin publicar')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Publicar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Publicar los cambios' })
    expect(await within(dialog).findByText('Propiedades por respuesta')).toBeTruthy()
    expect(within(dialog).getByText('3')).toBeTruthy()
    expect(within(dialog).getByText('2')).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Publicar versión 4' }))
    expect(
      await within(dialog).findByText(/Escribe una nota de al menos 3 caracteres/),
    ).toBeTruthy()
    expect(api.calls.some((c) => c.path === '/v1/assistant/publish')).toBe(false)

    await user.type(within(dialog).getByLabelText('Nota de la versión'), 'Solo 2 propiedades')
    await user.click(within(dialog).getByRole('button', { name: 'Publicar versión 4' }))
    await waitFor(() =>
      expect(api.calls.find((c) => c.path === '/v1/assistant/publish')?.body).toEqual({
        expectedRevision: 4,
        note: 'Solo 2 propiedades',
      }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Publicar los cambios' })).toBeNull(),
    )
  })
})
