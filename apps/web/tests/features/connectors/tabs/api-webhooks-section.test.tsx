import type { WebhookDelivery, WebhookEndpoint } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import {
  WebhooksSection,
  webhookKeys,
} from '../../../../src/features/connectors/tabs/api-webhooks-section'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

const NOW = '2026-11-07T15:00:00.000Z'
const SECRET = `whsec_${'c0ffee12'.repeat(8)}`

const endpoint: WebhookEndpoint = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  url: 'https://crm.cliente.com/webhooks/inmo',
  description: 'CRM de ventas',
  events: ['lead.created', 'appointment.created'],
  status: 'active',
  disabledReason: null,
  disabledAt: null,
  secretPrefix: 'whsec_1a2b3c4d',
  consecutiveFailures: 0,
  lastSuccessAt: NOW,
  lastFailureAt: null,
  createdAt: NOW,
  updatedAt: NOW,
}

const delivery = (patch: Partial<WebhookDelivery> = {}): WebhookDelivery => ({
  id: 'd1d2d3d4-0000-4000-8000-000000000001',
  endpointId: endpoint.id,
  eventId: 'e1',
  eventType: 'lead.created',
  status: 'succeeded',
  attempts: 1,
  responseStatus: 200,
  durationMs: 42,
  lastError: null,
  nextAttemptAt: null,
  lastAttemptAt: NOW,
  completedAt: NOW,
  isTest: false,
  payloadAvailable: true,
  createdAt: NOW,
  ...patch,
})

const page = (items: WebhookDelivery[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totalPages: 1,
})

describe('Webhooks — crear y secreto una sola vez', () => {
  it('crea con URL y eventos; el secreto se ve una vez y nunca queda en la caché', async () => {
    // La lista refleja lo creado (la prueba de envío vuelve a pedirla).
    let created = false
    const { calls } = stubApi({
      'GET /v1/webhook-endpoints': () => ({ body: { items: created ? [endpoint] : [] } }),
      'POST /v1/webhook-endpoints': () => {
        created = true
        return {
          status: 201,
          body: { ...endpoint, events: ['lead.created', 'lead.status_changed'], secret: SECRET },
        }
      },
      'POST /v1/webhook-endpoints/:id/test': () => ({
        body: delivery({ isTest: true, eventType: 'webhook.test' }),
      }),
    })
    const { queryClient } = renderWithSession(<WebhooksSection canManage />)
    expect(await screen.findByText('No tienes webhooks')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Crear webhook' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('URL del endpoint'), endpoint.url)
    // Quitar los preseleccionados de Citas y Escalaciones y marcar toda la sección Leads.
    await userEvent.click(within(dialog).getByLabelText('Cita agendada'))
    await userEvent.click(within(dialog).getByLabelText('Escalación nueva'))
    await userEvent.click(within(dialog).getByLabelText('Leads'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crear webhook' }))

    expect((await screen.findByTestId('webhook-secret')).textContent).toBe(SECRET)
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.body).toEqual({
      url: endpoint.url,
      description: null,
      events: ['lead.created', 'lead.status_changed', 'lead.bot_paused', 'lead.bot_unpaused'],
    })
    expect(JSON.stringify(queryClient.getQueryData(webhookKeys.list()))).not.toContain(SECRET)
    // Probar la URL sin salir del diálogo del secreto.
    await userEvent.click(screen.getByRole('button', { name: 'Enviar prueba' }))
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path.endsWith(`/${endpoint.id}/test`)),
      ).toBe(true),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Ya lo copié' }))
    await waitFor(() => expect(screen.queryByTestId('webhook-secret')).toBeNull())
    expect(document.body.textContent).not.toContain(SECRET)
    expect(await screen.findByText(endpoint.url)).toBeTruthy()
    expect(screen.getByText('whsec_1a2b3c4d…')).toBeTruthy()
  })

  it('validación: URL incompleta y sin eventos no se envían', async () => {
    const { calls } = stubApi({ 'GET /v1/webhook-endpoints': () => ({ body: { items: [] } }) })
    renderWithSession(<WebhooksSection canManage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Crear webhook' }))
    const dialog = await screen.findByRole('dialog')
    // «Elegir todos» / «Quitar todos» de una vez.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Elegir todos' }))
    expect(
      (within(dialog).getByLabelText('Propiedad desactivada') as HTMLButtonElement).getAttribute(
        'data-state',
      ),
    ).toBe('checked')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Quitar todos' }))
    // Vuelve a los tres preseleccionados para seguir con el caso de siempre.
    for (const e of ['Lead nuevo', 'Cita agendada', 'Escalación nueva']) {
      await userEvent.click(within(dialog).getByLabelText(e))
    }
    await userEvent.type(within(dialog).getByLabelText('URL del endpoint'), 'crm.com')
    for (const e of ['Cita agendada', 'Escalación nueva']) {
      await userEvent.click(within(dialog).getByLabelText(e))
    }
    await userEvent.click(within(dialog).getByLabelText('Lead nuevo'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crear webhook' }))
    expect(await within(dialog).findByText(/URL completa/)).toBeTruthy()
    expect(within(dialog).getByText('Elige al menos un evento')).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('el error de la API (SSRF) se muestra en el campo URL', async () => {
    stubApi({
      'GET /v1/webhook-endpoints': () => ({ body: { items: [] } }),
      'POST /v1/webhook-endpoints': () => ({
        status: 400,
        body: {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'La URL apunta a una dirección privada o reservada',
          },
        },
      }),
    })
    renderWithSession(<WebhooksSection canManage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Crear webhook' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(
      within(dialog).getByLabelText('URL del endpoint'),
      'https://169.254.169.254/x',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Crear webhook' }))
    expect(await within(dialog).findByText(/dirección privada o reservada/)).toBeTruthy()
  })
})

describe('Webhooks — acciones e historial', () => {
  it('enviar prueba llama a /test; el historial lista entregas y permite reenviar', async () => {
    const { calls } = stubApi({
      'GET /v1/webhook-endpoints': () => ({ body: { items: [endpoint] } }),
      [`POST /v1/webhook-endpoints/${endpoint.id}/test`]: () => ({
        body: delivery({ isTest: true, eventType: 'webhook.test' }),
      }),
      [`GET /v1/webhook-endpoints/${endpoint.id}/deliveries`]: () => ({
        body: page([
          delivery(),
          delivery({
            id: 'd1d2d3d4-0000-4000-8000-000000000002',
            status: 'dead',
            attempts: 8,
            responseStatus: 500,
            lastError: 'El destino respondió HTTP 500',
          }),
        ]),
      }),
      [`POST /v1/webhook-endpoints/${endpoint.id}/deliveries/:d/retry`]: () => ({
        body: delivery({ status: 'pending', attempts: 0 }),
      }),
    })
    renderWithSession(<WebhooksSection canManage />)
    await userEvent.click(
      await screen.findByRole('button', { name: `Más acciones del webhook ${endpoint.url}` }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Enviar prueba' }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/test'))).toBe(true))

    await userEvent.click(screen.getByRole('button', { name: 'Entregas' }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('El destino respondió HTTP 500')).toBeTruthy()
    expect(within(sheet).getByText('Fallido')).toBeTruthy()
    expect(within(sheet).getByText('8 intentos')).toBeTruthy()
    const retryButtons = within(sheet).getAllByRole('button', { name: 'Reenviar' })
    await userEvent.click(retryButtons[1] as HTMLElement)
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/retry'))).toBe(true),
    )
  })

  it('desactivado por fallos: aviso y opción de reactivar', async () => {
    const off: WebhookEndpoint = {
      ...endpoint,
      status: 'disabled',
      disabledReason: 'failures',
      consecutiveFailures: 20,
    }
    const { calls } = stubApi({
      'GET /v1/webhook-endpoints': () => ({ body: { items: [off] } }),
      [`PATCH /v1/webhook-endpoints/${endpoint.id}`]: () => ({ body: endpoint }),
    })
    renderWithSession(<WebhooksSection canManage />)
    expect(await screen.findByText('Desactivado por fallos')).toBeTruthy()
    expect(screen.getByText('Hay webhooks desactivados')).toBeTruthy()
    await userEvent.click(
      screen.getByRole('button', { name: `Más acciones del webhook ${endpoint.url}` }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reactivar' }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ enabled: true }),
    )
    expect(await screen.findByText('Activo')).toBeTruthy()
  })

  it('sin permiso de gestión: sin crear ni menú de acciones; la guía de firma se ve', async () => {
    stubApi({ 'GET /v1/webhook-endpoints': () => ({ body: { items: [endpoint] } }) })
    renderWithSession(<WebhooksSection canManage={false} />)
    expect(await screen.findByText(endpoint.url)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear webhook' })).toBeNull()
    // El menú existe, pero sin gestión solo ofrece «Ver entregas» (nada que modifique).
    await userEvent.click(screen.getByRole('button', { name: /Más acciones del webhook/ }))
    expect(await screen.findByRole('menuitem', { name: 'Ver entregas' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Editar' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Eliminar' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Verificar firma' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('Ejemplo en Node.js')).toBeTruthy()
    expect(within(sheet).getByText(/createHmac\('sha256', SECRET\)/)).toBeTruthy()
  })
})
