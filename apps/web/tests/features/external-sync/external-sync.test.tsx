import {
  type ExternalSyncSummary,
  INTEGRATION_UPDATE_SCHEMAS,
  type IntegrationStatus,
  type PropertySyncStatus,
} from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { IntegrationSyncPanel } from '../../../src/features/external-sync/components/integration-sync-panel'
import { PropertySyncCard } from '../../../src/features/external-sync/components/property-sync-card'
import { renderWithSession, stubApi } from '../settings/test-helpers'

const NOW = '2026-11-10T15:00:00.000Z'
const PROPERTY = '7b1d7f6e-3a52-4c11-9d2e-0f6a1b2c3d4e'

const wasi: IntegrationStatus = {
  kind: 'wasi',
  label: 'Wasi (CRM inmobiliario)',
  enabled: true,
  config: { id_company: '77', defaults: { id_country: 1 }, sync_enabled: false },
  secretsSet: ['token'],
  configured: true,
  source: 'tenant',
  updatedAt: NOW,
}

const summary: ExternalSyncSummary = {
  provider: 'wasi',
  configured: true,
  autoSync: false,
  counts: { synced: 12, pending: 0, error: 1, removed: 3 },
  lastSyncedAt: NOW,
}

describe('IntegrationSyncPanel', () => {
  it('muestra cuántas hay en cada estado, activa la automática sin perder la configuración y publica todo', async () => {
    const { calls } = stubApi({
      'GET /v1/integrations/:kind/sync': () => ({ body: summary }),
      'POST /v1/integrations/:kind/sync': () => ({ status: 202, body: { queued: 16 } }),
      'PUT /v1/integrations/:kind': (c) => ({
        body: { ...wasi, config: (c.body as { config: Record<string, unknown> }).config },
      }),
    })
    renderWithSession(<IntegrationSyncPanel status={wasi} provider="wasi" canManage />)
    expect(await screen.findByText('12')).toBeTruthy()
    expect(screen.getByText('publicadas')).toBeTruthy()
    expect(screen.getByText('con error')).toBeTruthy()

    await userEvent.click(screen.getByRole('switch', { name: 'Sincronización automática' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const put = calls.find((c) => c.method === 'PUT')?.body as { config: Record<string, unknown> }
    expect(put.config).toEqual({
      id_company: '77',
      defaults: { id_country: 1 },
      sync_enabled: true,
    })

    await userEvent.click(screen.getByRole('button', { name: 'Publicar todo' }))
    expect(await screen.findByText('16 propiedades en cola')).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST' && c.path === '/v1/integrations/wasi/sync')).toBe(
      true,
    )
  })

  it('el interruptor no reenvía claves guardadas que el contrato ya no declara', async () => {
    const legacy: IntegrationStatus = {
      ...wasi,
      config: {
        ...wasi.config,
        consignaciones_enabled: true,
        cities: { Bello: { id_region: 2, id_city: 9, viejo: 'x' } },
      },
    }
    const { calls } = stubApi({
      'GET /v1/integrations/:kind/sync': () => ({ body: summary }),
      'PUT /v1/integrations/:kind': (c) => ({
        body: { ...legacy, config: (c.body as { config: Record<string, unknown> }).config },
      }),
    })
    renderWithSession(<IntegrationSyncPanel status={legacy} provider="wasi" canManage />)
    await userEvent.click(await screen.findByRole('switch', { name: 'Sincronización automática' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const body = calls.find((c) => c.method === 'PUT')?.body
    expect(body).toEqual({
      config: {
        id_company: '77',
        defaults: { id_country: 1 },
        sync_enabled: true,
        cities: { Bello: { id_region: 2, id_city: 9 } },
      },
    })
    expect(INTEGRATION_UPDATE_SCHEMAS.wasi.safeParse(body).success).toBe(true)
  })

  it('Notion habla de registrar/archivar y sin permiso no ofrece el botón', async () => {
    stubApi({
      'GET /v1/integrations/:kind/sync': () => ({ body: { ...summary, provider: 'notion' } }),
    })
    renderWithSession(
      <IntegrationSyncPanel
        status={{ ...wasi, kind: 'notion', label: 'Notion' }}
        provider="notion"
        canManage={false}
      />,
    )
    expect(await screen.findByText('registradas')).toBeTruthy()
    expect(screen.getByText('archivadas')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Registrar todo' })).toBeNull()
    expect(
      screen.getByRole('switch', { name: 'Sincronización automática' }).hasAttribute('disabled'),
    ).toBe(true)
  })
})

const status = (items: Partial<PropertySyncStatus['items'][number]>[]): PropertySyncStatus => ({
  propertyId: PROPERTY,
  items: items.map((i) => ({
    provider: 'wasi',
    configured: true,
    autoSync: true,
    status: null,
    externalUrl: null,
    lastError: null,
    syncedAt: null,
    updatedAt: null,
    ...i,
  })),
})

describe('PropertySyncCard', () => {
  it('no se muestra sin integraciones propias ni historial', async () => {
    const { calls } = stubApi({
      'GET /v1/integrations/sync/properties/:id': () => ({
        body: status([
          { provider: 'wasi', configured: false },
          { provider: 'notion', configured: false },
        ]),
      }),
    })
    const { container } = renderWithSession(<PropertySyncCard propertyId={PROPERTY} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    await waitFor(() => expect(container.innerHTML).toBe(''))
  })

  it('estado por proveedor, enlace a la ficha y "Reintentar" en un error', async () => {
    const { calls } = stubApi({
      'GET /v1/integrations/sync/properties/:id': () => ({
        body: status([
          {
            provider: 'wasi',
            status: 'synced',
            externalUrl: 'https://info.wasi.co/x',
            syncedAt: NOW,
          },
          {
            provider: 'notion',
            status: 'error',
            lastError: 'Notion rechazó las credenciales: revisa la configuración de la integración',
            // Hubo un envío bueno antes: con error se muestra el último intento, no "Sincronizado".
            syncedAt: NOW,
            updatedAt: NOW,
          },
        ]),
      }),
      'POST /v1/integrations/sync/properties/:id': () => ({ status: 202, body: { queued: 1 } }),
    })
    renderWithSession(<PropertySyncCard propertyId={PROPERTY} />)
    expect(await screen.findByText('Publicada')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Abrir en Wasi' }).getAttribute('href')).toBe(
      'https://info.wasi.co/x',
    )
    expect(screen.getByText(/Notion rechazó las credenciales/)).toBeTruthy()
    expect(screen.getByText(/^Último intento/)).toBeTruthy()
    expect(screen.getAllByText(/^Sincronizado/)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path.endsWith(PROPERTY))).toBe(true),
    )
  })
})
