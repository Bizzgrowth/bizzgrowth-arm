import {
  publicSettingsSchema,
  STAFF_NOTICE_DEFAULTS,
  type Tenant,
  tenantSettingsSchema,
} from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StaffNoticesSection } from '@/features/settings/components/staff-notices-section'
import { renderWithSession, stubApi } from '../test-helpers'

/*
 * Configuración › Notificaciones › «Textos de los avisos»: sin texto propio se ve el de
 * siempre; «Personalizar», variables con un clic, vista previa, «Restablecer» y guardado.
 */

afterEach(() => vi.unstubAllGlobals())

const NOW = '2026-11-30T15:00:00.000Z'
const tenant = (staff_texts: Record<string, string> = {}): Tenant => ({
  id: '7a1d3c5e-2b4f-4d6a-8c1e-3f5a7b9d1c00',
  name: 'Inmobiliaria Sol',
  slug: 'sol',
  logoUrl: null,
  logoSourceUrl: null,
  logoCrop: null,
  plan: 'esencial',
  botPrompt: null,
  settings: tenantSettingsSchema.parse({ notifications: { staff_texts } }),
  publicSettings: publicSettingsSchema.parse({ whatsapp_contact: '+573001234567' }),
  publicCatalogUrl: 'https://app.test/p/sol',
  createdAt: NOW,
  updatedAt: NOW,
})

const box = (title: string) => {
  const el = screen.getByRole('heading', { name: title }).parentElement?.parentElement
    ?.parentElement
  if (!el) throw new Error(`sin el aviso ${title}`)
  return within(el)
}

describe('Textos de los avisos al equipo', () => {
  it('sin texto propio muestra el de siempre y ofrece «Personalizar»', async () => {
    stubApi({ 'GET /v1/tenant': () => ({ body: tenant() }) })
    renderWithSession(<StaffNoticesSection canManage />)
    await screen.findByRole('heading', { name: 'Cita nueva' })
    for (const t of [
      'Cita nueva',
      'Cita cancelada',
      'Cita reprogramada',
      'Propietario confirmó',
      'Cancelación tardía',
    ]) {
      expect(box(t).getByRole('button', { name: 'Personalizar' })).toBeTruthy()
    }
    const nueva = box('Cita nueva')
    expect(nueva.getByText(/Nueva cita agendada/)).toBeTruthy()
    expect(nueva.getByText(/el de siempre/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
  })

  it('personalizar, insertar una variable, ver la vista previa y guardar solo lo propio', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant() }),
      'PATCH /v1/tenant': (c) => {
        const texts = (
          c.body as { settings: { notifications: { staff_texts: Record<string, string> } } }
        ).settings.notifications.staff_texts
        return { body: tenant(texts) }
      },
    })
    renderWithSession(<StaffNoticesSection canManage />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Cita cancelada' })
    const c = box('Cita cancelada')
    await user.click(c.getByRole('button', { name: 'Personalizar' }))
    // Al personalizar se copia el de siempre: aún no hay cambios que guardar.
    const area = c.getByRole('textbox') as HTMLTextAreaElement
    expect(area.value).toBe(STAFF_NOTICE_DEFAULTS.appointment_cancelled)
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()

    await user.clear(area)
    await user.type(area, 'Se cayó la visita a ')
    await user.click(c.getByRole('button', { name: '{inmueble}' }))
    expect(area.value).toBe('Se cayó la visita a {inmueble}')
    expect(c.getByText('Se cayó la visita a Apartamento 101 · Chía')).toBeTruthy()

    await user.click(await screen.findByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(api.calls.some((x) => x.method === 'PATCH')).toBe(true))
    expect(api.calls.find((x) => x.method === 'PATCH')?.body).toEqual({
      settings: {
        notifications: { staff_texts: { appointment_cancelled: 'Se cayó la visita a {inmueble}' } },
      },
    })
  })

  it('una variable que el aviso no tiene se marca y no deja guardar', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant({ appointment_late_cancel: 'Hola {cliente}' }) }),
    })
    renderWithSession(<StaffNoticesSection canManage />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Cancelación tardía' })
    const c = box('Cancelación tardía')
    await user.type(c.getByRole('textbox'), ' {{notas}')
    expect(c.getByRole('alert').textContent).toMatch(/\{notas\}/)
    expect(screen.getByText('Revisa las variables marcadas')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(api.calls.some((x) => x.method === 'PATCH')).toBe(false)
  })

  it('«Restablecer» vuelve al de siempre y al guardar se quita el texto propio', async () => {
    const api = stubApi({
      'GET /v1/tenant': () => ({ body: tenant({ appointment_created: 'Cita de {cliente}' }) }),
      'PATCH /v1/tenant': () => ({ body: tenant() }),
    })
    renderWithSession(<StaffNoticesSection canManage />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Cita nueva' })
    const c = box('Cita nueva')
    expect(c.getByText('Cita de Laura Gómez')).toBeTruthy()
    await user.click(c.getByRole('button', { name: 'Restablecer' }))
    expect(c.getByRole('button', { name: 'Personalizar' })).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(api.calls.some((x) => x.method === 'PATCH')).toBe(true))
    expect(api.calls.find((x) => x.method === 'PATCH')?.body).toEqual({
      settings: { notifications: { staff_texts: {} } },
    })
  })

  it('sin permiso para administrar (solo lectura) no se puede editar', async () => {
    stubApi({
      'GET /v1/tenant': () => ({ body: tenant({ appointment_created: 'Cita de {cliente}' }) }),
    })
    renderWithSession(<StaffNoticesSection canManage={false} />, { role: 'agent' })
    await screen.findByRole('heading', { name: 'Cita nueva' })
    const c = box('Cita nueva')
    expect((c.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(true)
    expect((c.getByRole('button', { name: 'Restablecer' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
  })
})
