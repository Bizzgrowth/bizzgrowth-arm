import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TargetsManager } from '@/features/ai-alerts/targets-manager'
import NotificationsTab from '@/features/settings/tabs/notifications-tab'
import { API_BASE } from '@/lib/env'
import { platformAiHandlers } from '@/mocks/handlers/platform-ai'
import { renderWithRouter } from '../../support/utils'

/*
 * F2-B / — destinos de los avisos al equipo (Configuración › Notificaciones): agregar
 * (valida correo, celular y grupo antes de enviar), elegir qué avisos recibe cada uno (citas,
 * atención, fallas de la IA), encender/apagar, editar, probar y borrar desde la interfaz.
 */

const tests: string[] = []
const server = setupServer(
  http.post(`${API_BASE}/v1/tenant/ai-alerts/targets/:id/test`, ({ params }) => {
    tests.push(String(params.id))
    return HttpResponse.json({ success: true, data: { status: 'sent' } })
  }),
  ...platformAiHandlers,
)
beforeAll(() => server.listen())
afterAll(() => server.close())

describe('destinos de los avisos de la IA', () => {
  it('la pestaña explica a quién y de qué avisa, y lista los destinos con lo que reciben', async () => {
    await renderWithRouter(<NotificationsTab canManage />)
    expect(await screen.findByText('Avisos al equipo')).toBeTruthy()
    expect(screen.getByText(/en vez del asesor asignado/)).toBeTruthy()
    const row = (await screen.findByText('Asesores')).closest('li') as HTMLElement
    expect(
      within(row).getByText('Recibe: Citas, Atención del equipo, Fallas de la IA'),
    ).toBeTruthy()
  })

  it('al agregar elige qué avisos recibe (siempre al menos uno) y lo cambia al editar', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<TargetsManager scope="tenant" />)
    await screen.findByText('Asesores')
    await user.click(screen.getByRole('button', { name: 'Agregar destino' }))
    const picker = screen.getByRole('group', { name: 'Qué avisos recibe' })
    const boxes = within(picker).getAllByRole('checkbox')
    // En un celular no se ofrece el «Copiloto del equipo» (solo en grupos).
    expect(boxes.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'true', 'true'])
    await user.click(within(picker).getByRole('checkbox', { name: /Atención del equipo/ }))
    await user.click(within(picker).getByRole('checkbox', { name: /Fallas de la IA/ }))
    // El último marcado no se puede quitar.
    const citas = within(picker).getByRole('checkbox', { name: /Citas/ }) as HTMLButtonElement
    expect(citas.disabled).toBe(true)
    await user.type(screen.getByPlaceholderText('+57 300 123 4567'), '+57 300 555 9876')
    await user.type(screen.getByPlaceholderText('Gerencia, asesores…'), 'Agenda')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    const row = (await screen.findByText('Agenda')).closest('li') as HTMLElement
    expect(within(row).getByText('Recibe: Citas')).toBeTruthy()

    await user.click(within(row).getByRole('button', { name: /^Acciones de Agenda/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Editar' }))
    const edit = within(row).getByRole('group', { name: 'Qué avisos recibe' })
    await user.click(within(edit).getByRole('checkbox', { name: /Atención del equipo/ }))
    await user.click(within(row).getByRole('button', { name: 'Guardar' }))
    expect(await within(row).findByText('Recibe: Citas, Atención del equipo')).toBeTruthy()
  })

  it('valida antes de enviar, agrega, prueba, apaga y borra', async () => {
    const user = userEvent.setup()
    await renderWithRouter(<TargetsManager scope="tenant" />)
    await screen.findByText('Asesores')
    // El formulario se abre al pedirlo y arranca en WhatsApp (el correo no está configurado).
    await user.click(screen.getByRole('button', { name: 'Agregar destino' }))
    const add = screen.getByRole('button', { name: 'Agregar' }) as HTMLButtonElement
    expect(add.disabled).toBe(true)
    await user.type(screen.getByPlaceholderText('+57 300 123 4567'), '123')
    await user.click(add)
    expect(await screen.findByText(/Escribe un celular válido/)).toBeTruthy()

    const phone = screen.getByPlaceholderText('+57 300 123 4567')
    await user.clear(phone)
    await user.type(phone, '+57 300 555 1234')
    await user.type(screen.getByPlaceholderText('Gerencia, asesores…'), 'Gerencia')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    const row = (await screen.findByText('Gerencia')).closest('li') as HTMLElement
    expect(within(row).getByText(/\+57 300 555 1234/)).toBeTruthy()

    await user.click(within(row).getByRole('button', { name: /^Acciones de Gerencia/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Enviar prueba' }))
    await waitFor(() => expect(tests).toHaveLength(1))

    const toggle = within(row).getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await user.click(toggle)
    await waitFor(() =>
      expect(within(row).getByRole('switch').getAttribute('aria-checked')).toBe('false'),
    )

    await user.click(within(row).getByRole('button', { name: /^Acciones de Gerencia/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Borrar' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Borrar' }))
    await waitFor(() => expect(screen.queryByText('Gerencia')).toBeNull())
  })
})
