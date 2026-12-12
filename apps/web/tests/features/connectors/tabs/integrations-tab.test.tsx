import {
  INTEGRATION_LABELS,
  INTEGRATION_UPDATE_SCHEMAS,
  type IntegrationKind,
  type IntegrationStatus,
} from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import IntegrationsTab from '../../../../src/features/connectors/tabs/integrations-tab'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * Conectores con "mínimos datos": el estado de cada tarjeta en lenguaje simple y, al guardar,
 * la conexión se prueba sola y el resultado queda a la vista.
 */

const status = (
  kind: IntegrationKind,
  extra: Partial<IntegrationStatus> = {},
): IntegrationStatus => ({
  kind,
  label: INTEGRATION_LABELS[kind],
  enabled: false,
  config: {},
  secretsSet: [],
  configured: false,
  source: 'none',
  updatedAt: null,
  ...extra,
})

const items = [
  status('meta_app', { enabled: true, configured: true, source: 'env' }),
  status('email'),
  status('twilio', {
    enabled: true,
    source: 'tenant',
    config: { account_sid: `AC${'0'.repeat(32)}` },
  }),
  status('stripe', { source: 'tenant', secretsSet: ['secret_key'] }),
]

const card = (label: string) => {
  const li = screen.getByText(label).closest('li')
  if (!li) throw new Error(`sin tarjeta ${label}`)
  return within(li)
}

describe('Integraciones — estado claro y prueba automática', () => {
  it('cada tarjeta dice si está conectada, le faltan datos, está apagada o sin conectar', async () => {
    stubApi({ 'GET /v1/integrations': () => ({ body: { items } }) })
    renderWithSession(<IntegrationsTab canManage />)
    await screen.findByText('App de Meta')
    expect(card('App de Meta').getByText('Conectada')).toBeTruthy()
    expect(card('App de Meta').getByText('Del servidor')).toBeTruthy()
    // El Empleado IA usa la cadena de la Consola; no hay claves de IA por inmobiliaria.
    expect(screen.queryByText('Google AI (Gemini)')).toBeNull()
    expect(screen.queryByText('OpenAI')).toBeNull()
    expect(card('Correo (SMTP)').getByText('Sin conectar')).toBeTruthy()
    expect(card('Correo (SMTP)').getByRole('button', { name: 'Conectar' })).toBeTruthy()
    expect(card('Twilio').getByText('Faltan datos')).toBeTruthy()
    expect(card('Twilio').getByRole('button', { name: 'Editar' })).toBeTruthy()
    expect(card('Stripe').getByText('Desactivada')).toBeTruthy()
  })

  it('conectar el correo pide solo proveedor, correo y contraseña; al guardar prueba la conexión', async () => {
    const saved = status('email', {
      enabled: true,
      configured: true,
      source: 'tenant',
      secretsSet: ['pass'],
      config: { host: 'smtp.gmail.com', port: 587, secure: false, user: 'a@b.co', from: 'a@b.co' },
    })
    const { calls } = stubApi({
      'GET /v1/integrations': () => ({ body: { items } }),
      'PUT /v1/integrations/:kind': () => ({ body: saved }),
      'POST /v1/integrations/:kind/test': () => ({
        body: { ok: true, message: 'Servidor SMTP accesible' },
      }),
    })
    renderWithSession(<IntegrationsTab canManage />)
    await screen.findByText('Correo (SMTP)')
    await userEvent.click(card('Correo (SMTP)').getByRole('button', { name: 'Conectar' }))
    const sheet = await screen.findByRole('dialog')
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Gmail / Google Workspace' }))
    expect(within(sheet).getByText(/verificación en dos pasos/)).toBeTruthy()
    await userEvent.type(within(sheet).getByLabelText(/Usuario/), 'a@b.co')
    await userEvent.type(within(sheet).getByLabelText('Contraseña SMTP'), 'abcd efgh ijkl mnop')
    await userEvent.click(within(sheet).getByRole('button', { name: 'Guardar' }))

    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/v1/integrations/email/test'),
      ).toBe(true),
    )
    const put = calls.find((c) => c.method === 'PUT')
    expect(INTEGRATION_UPDATE_SCHEMAS.email.safeParse(put?.body).success).toBe(true)
    expect(put?.body).toMatchObject({
      config: { host: 'smtp.gmail.com', port: 587, secure: false, user: 'a@b.co', from: 'a@b.co' },
      secrets: { pass: 'abcd efgh ijkl mnop' },
    })
    expect(await screen.findByText('Servidor SMTP accesible')).toBeTruthy()
    expect(card('Correo (SMTP)').getByText('Conectada')).toBeTruthy()
  })
})
