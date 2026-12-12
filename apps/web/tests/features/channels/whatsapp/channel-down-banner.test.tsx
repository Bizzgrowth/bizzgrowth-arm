import type { UserRole } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ChannelDownBanner } from '../../../../src/features/channels/whatsapp/channel-down-banner'
import { queryKeys } from '../../../../src/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../../support/utils'
import { number, route } from '../../../support/whatsapp-numbers'
import { stubApi } from '../../settings/test-helpers'

/*
 * Aviso del panel cuando una línea de WhatsApp se CAE (ya avisada al equipo): lo ven todos
 * los roles; solo el admin tiene el enlace para reconectar. Conectada o desconectada a mano: nada.
 */

const DOWN = '2026-12-06T14:00:00.000Z'

const instagram = (over: Record<string, unknown> = {}) => ({
  id: '9c3f5e7a-4d6b-4f8c-8e3a-5b7c9d1f3e03',
  channelType: 'instagram',
  provider: 'instagram',
  name: 'Instagram',
  isDefault: false,
  status: 'error',
  phoneNumber: null,
  accountHandle: '@inmo_demo',
  connectedAt: null,
  externalId: null,
  lastError: null,
  hasCredentials: true,
  webhookUrl: '/webhooks/instagram',
  sharedWebhookUrl: null,
  providerConfigured: true,
  downSince: DOWN,
  createdAt: DOWN,
  updatedAt: DOWN,
  ...over,
})

async function renderBanner(
  role: UserRole,
  routes = [route({ status: 'disconnected', downSince: DOWN })],
  channels: unknown[] = [],
) {
  stubApi({
    'GET /v1/whatsapp/numbers': () => ({ body: { items: [number({ routes })] } }),
    'GET /v1/channels': () => ({ body: { items: channels } }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  await renderWithRouter(<ChannelDownBanner />, { queryClient })
}

describe('aviso de canal caído', () => {
  it('admin: dice qué línea se cayó y enlaza a Conectores › Canales', async () => {
    await renderBanner('admin')
    expect(await screen.findByText(/se desconectó/)).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Reconectar' })
    expect(link.getAttribute('href')).toContain('/conectores')
    expect(link.getAttribute('href')).toContain('tab=channels')
  })

  it('asesor: ve el aviso, sin el enlace (no puede reconectar)', async () => {
    await renderBanner('agent')
    expect(await screen.findByText(/Avísale a un administrador/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Reconectar' })).toBeNull()
  })

  it('conectada (o desconectada a mano, sin caída avisada): no hay aviso', async () => {
    await renderBanner('admin', [route({ status: 'connected', downSince: null })])
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/se desconectó/)).toBeNull()
  })

  it('Instagram caído: el aviso lo nombra aunque WhatsApp esté bien', async () => {
    await renderBanner('admin', [route({ status: 'connected', downSince: null })], [instagram()])
    expect(await screen.findByText(/Instagram \(@inmo_demo\)/)).toBeTruthy()
    expect(screen.getByText(/se desconectó/)).toBeTruthy()
  })

  it('Instagram y WhatsApp caídos: cuenta los demás', async () => {
    await renderBanner('admin', undefined, [instagram()])
    expect(await screen.findByText(/y 1 más/)).toBeTruthy()
  })

  it('Instagram sin caída avisada: no hay aviso', async () => {
    await renderBanner(
      'admin',
      [route({ status: 'connected', downSince: null })],
      [instagram({ downSince: null })],
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/se desconectó/)).toBeNull()
  })
})
