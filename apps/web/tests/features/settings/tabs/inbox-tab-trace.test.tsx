import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import InboxTab from '@/features/settings/tabs/inbox-tab'
import { renderWithSession, stubApi } from '../test-helpers'

/*
 * Configuración › Bandeja › Trazabilidad: quién ve lo eliminado u oculto (por defecto
 * todo el equipo), quién oculta «para mí» y el «escribiendo…» hacia el cliente; editable por el
 * admin, solo lectura para el resto.
 */

const NOW = '2026-11-28T15:00:00.000Z'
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

describe('Configuración › Bandeja: trazabilidad', () => {
  it('por defecto todo el equipo ve lo eliminado; el admin cambia y guarda los tres ajustes', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<InboxTab canManage />)
    const user = userEvent.setup()
    const view = await screen.findByRole('combobox', {
      name: 'Ven el contenido de lo eliminado u oculto',
    })
    expect(view.textContent).toContain('Todo el equipo')
    await user.click(view)
    await user.click(await screen.findByRole('option', { name: 'Solo administradores' }))
    await user.click(screen.getByRole('switch', { name: /cuando el asesor escribe/ }))
    // El «escribiendo…» del Empleado IA hacia el cliente también se puede apagar.
    const ai = screen.getByRole('switch', { name: /mientras el Empleado IA prepara la respuesta/ })
    expect(ai.getAttribute('aria-checked')).toBe('true')
    await user.click(ai)
    await user.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')?.body as {
      settings: { inbox: Record<string, unknown> }
    }
    expect(patch.settings.inbox).toMatchObject({
      deleted_content_visibility: 'admins',
      hide_for_me: 'team',
      share_typing: false,
      assistant_typing: false,
    })
  })

  it('sin permiso de administrar: los controles quedan deshabilitados', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<InboxTab canManage={false} />, { role: 'agent' })
    const hide = await screen.findByRole('combobox', { name: /Eliminar para mí/ })
    expect(hide.hasAttribute('disabled') || hide.getAttribute('data-disabled') !== null).toBe(true)
    for (const s of screen.getAllByRole('switch', { name: /escribiendo/ })) {
      expect((s as HTMLButtonElement).disabled).toBe(true)
    }
  })
})
