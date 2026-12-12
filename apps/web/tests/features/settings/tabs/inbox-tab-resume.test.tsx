import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InboxTab from '@/features/settings/tabs/inbox-tab'
import { renderWithSession, stubApi } from '../test-helpers'

/*
 * Configuración › Bandeja: hasta qué antigüedad del último mensaje del cliente el Empleado
 * IA atiende lo pendiente al devolverle el chat (24 h por defecto, 1–168). Editable por el admin.
 */

const NOW = '2026-11-29T15:00:00.000Z'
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

const LABEL = 'Responde lo pendiente si el último mensaje del cliente tiene menos de'

afterEach(() => vi.unstubAllGlobals())

describe('Configuración › Bandeja: al devolverle el chat al Empleado IA', () => {
  it('24 h por defecto; el admin lo cambia y se guarda en settings.inbox', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<InboxTab canManage />)
    const slider = await screen.findByRole('slider', { name: LABEL })
    expect(slider.getAttribute('aria-valuenow')).toBe('24')
    expect(slider.getAttribute('aria-valuemin')).toBe('1')
    expect(slider.getAttribute('aria-valuemax')).toBe('168')
    expect(screen.getByText(/espera a que el cliente vuelva a escribir/)).toBeTruthy()
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(await screen.findByText('26 h')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')?.body as {
      settings: { inbox: Record<string, unknown> }
    }
    expect(patch.settings.inbox.assistant_resume_max_hours).toBe(26)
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
