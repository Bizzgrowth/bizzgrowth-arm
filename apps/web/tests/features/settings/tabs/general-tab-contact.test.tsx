import { publicSettingsSchema, type Tenant, tenantSettingsSchema } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import GeneralTab from '@/features/settings/tabs/general-tab'
import { renderWithSession, stubApi } from '../test-helpers'

const NOW = '2026-11-07T15:00:00.000Z'

function tenant(publicSettings: Record<string, unknown>): Tenant {
  return {
    id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
    name: 'Inmobiliaria Sol',
    slug: 'sol',
    logoUrl: null,
    logoSourceUrl: null,
    logoCrop: null,
    plan: 'esencial',
    botPrompt: null,
    settings: tenantSettingsSchema.parse({}),
    publicSettings: publicSettingsSchema.parse(publicSettings),
    publicCatalogUrl: 'https://app.test/p/sol',
    createdAt: NOW,
    updatedAt: NOW,
  }
}

describe('Configuración › General: contacto público obligatorio', () => {
  it('sin WhatsApp ni teléfono no guarda y pide el número', async () => {
    const api = stubApi({ 'GET /v1/tenant': () => ({ body: tenant({}) }) })
    renderWithSession(<GeneralTab canManage />)
    const user = userEvent.setup()
    const name = await screen.findByLabelText('Nombre comercial')
    await user.type(name, ' S.A.S.')
    await user.click(await screen.findByRole('button', { name: 'Guardar cambios' }))
    expect(await screen.findByText(/Indica un WhatsApp o, si no tienes, un teléfono/)).toBeTruthy()
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('con solo teléfono de llamadas guarda ambos números normalizados', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant({ contact_phone: '+576044445566' }) }),
      'PATCH /v1/tenant': () => ({ body: tenant({ contact_phone: '+576044445566' }) }),
    })
    renderWithSession(<GeneralTab canManage />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Nombre comercial'), ' S.A.S.')
    await user.click(await screen.findByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.body).toMatchObject({
      publicSettings: { whatsapp_contact: null, contact_phone: '+576044445566' },
    })
  })

  it('el mensaje del botón de WhatsApp se edita con variables, se ve y se guarda', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant({ whatsapp_contact: '+573105743987' }) }),
      'PATCH /v1/tenant': () => ({ body: tenant({ whatsapp_contact: '+573105743987' }) }),
    })
    renderWithSession(<GeneralTab canManage />)
    const user = userEvent.setup()
    const box = await screen.findByLabelText('Mensaje del botón de WhatsApp')
    // Vacío: la vista previa muestra el de siempre.
    expect(screen.getByText(/Hola, me interesa este inmueble:/)).toBeTruthy()
    await user.type(box, 'Hola Sol, quiero ver ')
    await user.click(screen.getByRole('button', { name: '{inmueble}' }))
    expect(await screen.findByText(/Hola Sol, quiero ver Apartamento 101 · Chía/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(api.calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = api.calls.find((c) => c.method === 'PATCH')
    expect(patch?.body).toMatchObject({
      publicSettings: { whatsapp_message: 'Hola Sol, quiero ver {inmueble}' },
    })
  })
})
