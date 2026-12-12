import {
  type ApiKey,
  INTEGRATION_LABELS,
  type IntegrationKind,
  type IntegrationStatus,
  type WebhookEndpoint,
} from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ApiKeysTab from '../../../../src/features/connectors/tabs/api-keys-tab'
import { WebhooksSection } from '../../../../src/features/connectors/tabs/api-webhooks-section'
import IntegrationsTab from '../../../../src/features/connectors/tabs/integrations-tab'
import { expectSameMenu, threeWays } from '../../../support/row-menus'
import { renderWithSession, stubApi } from '../../settings/test-helpers'

/*
 * API keys, webhooks e integraciones: el «⋯», el clic derecho, la tecla de menú y la
 * pulsación larga abren el MISMO menú (mismas opciones, mismo orden).
 */

const NOW = '2026-11-07T15:00:00.000Z'

const key: ApiKey = {
  id: 'e5f6a7b8-1c2d-4e3f-8a4b-5c6d7e8f9a01',
  name: 'Formulario del sitio web',
  label: null,
  keyPrefix: '3f9a2c71',
  scopes: ['read', 'write'],
  isActive: true,
  rateLimitPerMinute: 60,
  lastUsedAt: null,
  expiresAt: null,
  createdBy: null,
  createdAt: NOW,
}

const endpoint: WebhookEndpoint = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  url: 'https://crm.cliente.com/webhooks/inmo',
  description: null,
  events: ['lead.created'],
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

const li = (text: string) => () => screen.getByText(text).closest('li')

describe('Conectores: el mismo menú por las cuatro vías', () => {
  it('API keys: editar, rotar, revocar y eliminar', async () => {
    stubApi({ 'GET /v1/api-keys': () => ({ body: { items: [key] } }) })
    renderWithSession(<ApiKeysTab canManage />)
    await screen.findByText(key.name)
    const ways = await threeWays(`Más acciones de ${key.name}`, li(key.name))
    expectSameMenu(ways, ['Editar', 'Rotar clave', 'Revocar', 'Eliminar'])
  })

  it('API keys revocada: solo eliminar', async () => {
    stubApi({
      'GET /v1/api-keys': () => ({ body: { items: [{ ...key, isActive: false }] } }),
    })
    renderWithSession(<ApiKeysTab canManage />)
    await screen.findByText(key.name)
    const ways = await threeWays(`Más acciones de ${key.name}`, li(key.name))
    expectSameMenu(ways, ['Eliminar'])
  })

  it('API keys sin permiso de gestión: sin «⋯» y el clic derecho es el del navegador', async () => {
    stubApi({ 'GET /v1/api-keys': () => ({ body: { items: [key] } }) })
    renderWithSession(<ApiKeysTab canManage={false} />)
    await screen.findByText(key.name)
    expect(screen.queryByRole('button', { name: /Más acciones de/ })).toBeNull()
  })

  it('Webhooks: entregas, prueba, editar, rotar, desactivar y eliminar', async () => {
    stubApi({ 'GET /v1/webhook-endpoints': () => ({ body: { items: [endpoint] } }) })
    renderWithSession(<WebhooksSection canManage />)
    await screen.findByText(endpoint.url)
    const ways = await threeWays(`Más acciones del webhook ${endpoint.url}`, li(endpoint.url))
    expectSameMenu(ways, [
      'Ver entregas',
      'Enviar prueba',
      'Editar',
      'Rotar secreto',
      'Desactivar',
      'Eliminar',
    ])
  })

  it('Integraciones: editar, probar, habilitar y eliminar la configuración propia', async () => {
    const status = (kind: IntegrationKind, extra: Partial<IntegrationStatus>) => ({
      kind,
      label: INTEGRATION_LABELS[kind],
      enabled: true,
      config: {},
      secretsSet: [],
      configured: true,
      source: 'tenant' as const,
      updatedAt: null,
      ...extra,
    })
    stubApi({
      'GET /v1/integrations': () => ({
        body: { items: [status('twilio', {}), status('email', { source: 'env', enabled: false })] },
      }),
    })
    renderWithSession(<IntegrationsTab canManage />)
    await screen.findByText('Twilio')
    const own = await threeWays('Más acciones de Twilio', li('Twilio'))
    expectSameMenu(own, ['Editar', 'Probar conexión', 'Deshabilitar', 'Eliminar configuración'])
  })
})
