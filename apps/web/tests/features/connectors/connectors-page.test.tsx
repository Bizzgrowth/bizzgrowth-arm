import type { UserRole } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { requireAnyPermission } from '@/features/auth/guards'
import { ConnectorsPage } from '@/features/connectors/connectors-page'
import {
  CONNECTORS_ACCESS,
  type ConnectorTab,
  parseConnectorsSearch,
} from '@/features/connectors/connectors-tabs'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'
import { number, overview } from '../../support/whatsapp-numbers'
import { stubApi } from '../settings/test-helpers'

/*
 * Conectores: Canales, Integraciones y API keys con webhooks (antes pestañas de
 * Configuración). Mismos permisos que tenían: el asesor solo ve Canales (en solo lectura) y solo
 * lectura no entra (404 genérico).
 */

function renderAt(tab: ConnectorTab, role: UserRole = 'admin') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  return renderWithRouter(<ConnectorsPage tab={tab} onTabChange={() => {}} />, { queryClient })
}

const channelsApi = () =>
  stubApi({
    'GET /v1/whatsapp/overview': () => ({ body: overview() }),
    'GET /v1/whatsapp/numbers': () => ({ body: { items: [number()] } }),
    'GET /v1/channels': () => ({ body: { items: [] } }),
  })

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Sección de conectores' }))
    .getAllByRole('tab')
    .map((t) => t.textContent?.trim())

describe('parseConnectorsSearch', () => {
  it('acepta sus pestañas y cae en Canales con cualquier otro valor (sin alias viejos)', () => {
    expect(parseConnectorsSearch({ tab: 'api' })).toEqual({ tab: 'api' })
    expect(parseConnectorsSearch({ tab: 'integrations' })).toEqual({ tab: 'integrations' })
    for (const v of ['whatsapp', 'canales', 'api-keys', 'nope', undefined]) {
      expect(parseConnectorsSearch({ tab: v })).toEqual({ tab: 'channels' })
    }
  })
})

describe('ConnectorsPage', () => {
  it('admin: Canales, Integraciones y API keys y webhooks; Canales muestra WhatsApp + Instagram/Messenger', async () => {
    channelsApi()
    await renderAt('channels')
    expect(await screen.findByText('Ventas')).toBeTruthy()
    expect(tabNames()).toEqual(['Canales', 'Integraciones', 'API keys y webhooks'])
    expect(await screen.findByText('+57 300 123 4567')).toBeTruthy()
    expect(await screen.findByText('Instagram Direct')).toBeTruthy()
    expect(await screen.findByText('Facebook Messenger')).toBeTruthy()
  })

  it('asesor: solo Canales; ?tab=api cae en Canales sin revelar las demás', async () => {
    channelsApi()
    await renderAt('api', 'agent')
    expect(await screen.findByText('Ventas')).toBeTruthy()
    expect(tabNames()).toEqual(['Canales'])
    expect(screen.getByRole('tab', { name: /Canales/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByText(/API keys/)).toBeNull()
  })

  it('la ruta deja pasar a admin y asesor; solo lectura recibe el 404 genérico', () => {
    for (const role of ['admin', 'agent'] as const) {
      expect(() => requireAnyPermission(makeSession(role), CONNECTORS_ACCESS)).not.toThrow()
    }
    expect(() => requireAnyPermission(makeSession('read_only'), CONNECTORS_ACCESS)).toThrow()
  })
})
