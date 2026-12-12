import {
  INTEGRATION_LABELS,
  INTEGRATION_UPDATE_SCHEMAS,
  type IntegrationStatus,
  integrationTestResultSchema,
} from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import IntegrationsTab from '../../../../src/features/connectors/tabs/integrations-tab'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * Tarjeta del conector ElevenLabs: la clave se pega una vez (nunca se muestra completa) y
 * «Probar conexión» muestra el plan, el saldo y las voces de la cuenta.
 */

const status = (extra: Partial<IntegrationStatus> = {}): IntegrationStatus => ({
  kind: 'elevenlabs',
  label: INTEGRATION_LABELS.elevenlabs,
  enabled: false,
  config: {},
  secretsSet: [],
  configured: false,
  source: 'none',
  updatedAt: null,
  ...extra,
})

const TEST_OK = {
  ok: true,
  message: 'ElevenLabs conectado: plan creator, 98.800 créditos disponibles y 2 voces',
  voice: {
    plan: {
      tier: 'creator',
      status: 'active',
      creditsUsed: 1200,
      creditsLimit: 100000,
      creditsLeft: 98800,
      resetsAt: '2026-12-12T00:00:00.000Z',
    },
    voices: [
      {
        voice_id: 'v1',
        name: 'Valentina',
        gender: 'female',
        accent: 'colombiano',
        preview_url: 'https://cdn.test/v/1.mp3',
      },
      { voice_id: 'v2', name: 'Camilo', gender: 'male', accent: 'paisa', preview_url: null },
    ],
  },
}

const card = () => {
  const li = screen.getByText(INTEGRATION_LABELS.elevenlabs).closest('li')
  if (!li) throw new Error('sin tarjeta de ElevenLabs')
  return within(li)
}

describe('Conector ElevenLabs', () => {
  it('el contrato del resultado de la prueba acepta el saldo y las voces', () => {
    expect(integrationTestResultSchema.safeParse(TEST_OK).success).toBe(true)
  })

  it('conectar pide solo la clave; al guardar prueba y muestra saldo y voces', async () => {
    const saved = status({
      enabled: true,
      configured: true,
      source: 'tenant',
      secretsSet: ['api_key'],
      config: { key_last4: 'k3Yz' },
    })
    const { calls } = stubApi({
      'GET /v1/integrations': () => ({ body: { items: [status()] } }),
      'PUT /v1/integrations/:kind': () => ({ body: saved }),
      'POST /v1/integrations/:kind/test': () => ({ body: TEST_OK }),
    })
    renderWithSession(<IntegrationsTab canManage />)
    await screen.findByText(INTEGRATION_LABELS.elevenlabs)
    await userEvent.click(card().getByRole('button', { name: 'Conectar' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText(/Text to Speech/)).toBeTruthy()
    await userEvent.type(
      within(sheet).getByLabelText('Clave de API de ElevenLabs'),
      'sk_clave_de_prueba',
    )
    await userEvent.click(within(sheet).getByRole('button', { name: 'Guardar' }))

    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'POST' && c.path === '/v1/integrations/elevenlabs/test'),
      ).toBe(true),
    )
    const put = calls.find((c) => c.method === 'PUT')
    expect(INTEGRATION_UPDATE_SCHEMAS.elevenlabs.safeParse(put?.body).success).toBe(true)
    expect(put?.body).toMatchObject({ secrets: { api_key: 'sk_clave_de_prueba' } })

    const details = await screen.findByTestId('voice-test')
    expect(within(details).getByText('Plan creator')).toBeTruthy()
    expect(within(details).getByText(/98\.800 de 100\.000 créditos/)).toBeTruthy()
    expect(within(details).getByText('Valentina')).toBeTruthy()
    expect(within(details).getByText(/Masculina · paisa/)).toBeTruthy()
    // Solo la voz con vista previa ofrece escucharla.
    expect(within(details).getAllByRole('button', { name: /Escuchar la voz de/ })).toHaveLength(1)
    // La clave pegada nunca vuelve a la pantalla.
    expect(document.body.textContent).not.toContain('sk_clave_de_prueba')
  })

  it('una clave inválida muestra el mensaje claro y ninguna voz', async () => {
    stubApi({
      'GET /v1/integrations': () => ({
        body: {
          items: [
            status({ enabled: true, configured: true, source: 'tenant', secretsSet: ['api_key'] }),
          ],
        },
      }),
      'POST /v1/integrations/:kind/test': () => ({
        body: {
          ok: false,
          message: 'La clave de ElevenLabs no es válida: revísala o crea una nueva',
        },
      }),
    })
    renderWithSession(<IntegrationsTab canManage />)
    await screen.findByText(INTEGRATION_LABELS.elevenlabs)
    await userEvent.click(card().getByRole('button', { name: 'Probar conexión' }))
    expect(await screen.findByText(/no es válida/)).toBeTruthy()
    expect(screen.queryByTestId('voice-test')).toBeNull()
  })
})
