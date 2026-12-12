import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InboxTab from '@/features/settings/tabs/inbox-tab'
import { renderWithSession, stubApi } from '../test-helpers'

/*
 * Configuración › Bandeja: horas sin mensajes para marcar un chat «Cerrada» (24 por
 * defecto, 1–720). El chat nunca sale de la Bandeja por esto; solo se marca.
 */

const NOW = '2026-11-30T15:00:00.000Z'
const tenant = (): Tenant => ({
  id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
  name: 'Inmobiliaria Sol',
  slug: 'sol',
  logoUrl: null,
  logoSourceUrl: null,
  logoCrop: null,
  plan: 'esencial',
  botPrompt: null,
  settings: tenantSettingsSchema.parse({}),
  publicSettings: publicSettingsSchema.parse({}),
  publicCatalogUrl: 'https://app.test/p/sol',
  createdAt: NOW,
  updatedAt: NOW,
})

const LABEL = 'Marcar como «Cerrada» tras'

afterEach(() => vi.unstubAllGlobals())

describe('Configuración › Bandeja: chats inactivos', () => {
  it('24 h por defecto, rango 1–720; el admin lo cambia y se guarda en settings.inbox', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<InboxTab canManage />)
    const slider = await screen.findByRole('slider', { name: LABEL })
    expect(slider.getAttribute('aria-valuenow')).toBe('24')
    expect(slider.getAttribute('aria-valuemin')).toBe('1')
    expect(slider.getAttribute('aria-valuemax')).toBe('720')
    expect(screen.getByText(/Ningún chat desaparece de la Bandeja/)).toBeTruthy()
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(await screen.findByText('25 h')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')?.body as {
      settings: { inbox: Record<string, unknown> }
    }
    expect(patch.settings.inbox.stale_conversation_hours).toBe(25)
  })

  it('sin permiso de administrar queda deshabilitado', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<InboxTab canManage={false} />, { role: 'agent' })
    const slider = await screen.findByRole('slider', { name: LABEL })
    const disabled =
      slider.getAttribute('aria-disabled') === 'true' || slider.hasAttribute('data-disabled')
    expect(disabled).toBe(true)
  })
})
