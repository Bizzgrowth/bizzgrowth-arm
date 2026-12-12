import type { User } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import TeamTab from '../../../../src/features/settings/tabs/team-tab'
import { renderWithSession, stubApi } from '../test-helpers'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }),
}))

const NOW = '2026-11-07T15:00:00.000Z'
const user = (over: Partial<User>): User => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  tenantId: '00000000-0000-4000-8000-0000000000f1',
  email: 'luis@sol.co',
  fullName: 'Luis Pérez',
  avatarUrl: null,
  avatarSourceUrl: null,
  avatarCrop: null,
  phone: '+573001234567',
  role: 'agent',
  isActive: true,
  status: 'active',
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
})

const page = (items: User[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 100,
  totalPages: 1,
})

/** Etiquetas visibles de los campos del formulario, en orden. */
function fieldLabels(dialog: HTMLElement) {
  return within(dialog)
    .getAllByText(/^(Nombre completo|Correo electrónico|Teléfono \(opcional\)|Rol)$/)
    .map((el) => el.textContent)
}

describe('Configuración › Equipo', () => {
  it('O-3: editar usa exactamente el mismo formulario que invitar', async () => {
    stubApi({ 'GET /v1/users': () => ({ body: page([user({})]) }) })
    renderWithSession(<TeamTab canManage />)
    await userEvent.click(await screen.findByRole('button', { name: /Invitar usuario/ }))
    const invite = await screen.findByRole('dialog')
    const inviteFields = fieldLabels(invite)
    expect(within(invite).getByLabelText('Indicativo del país')).toBeTruthy()
    await userEvent.click(within(invite).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: 'Acciones para Luis Pérez' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Editar datos/ }))
    const edit = await screen.findByRole('dialog')
    expect(fieldLabels(edit)).toEqual(inviteFields)
    expect(inviteFields).toEqual([
      'Nombre completo',
      'Correo electrónico',
      'Teléfono (opcional)',
      'Rol',
    ])
    // El indicativo va aparte y el número local se muestra sin el +57 (O-1).
    expect(within(edit).getByLabelText('Indicativo del país')).toBeTruthy()
    expect((within(edit).getByDisplayValue('300 123 4567') as HTMLInputElement).type).toBe('tel')
    // El correo es el usuario de acceso: visible pero de solo lectura.
    const email = within(edit).getByDisplayValue('luis@sol.co') as HTMLInputElement
    expect(email.readOnly).toBe(true)
  })

  it('O-3: guarda solo lo que cambió', async () => {
    const { calls } = stubApi({
      'GET /v1/users': () => ({ body: page([user({})]) }),
      'PATCH /v1/users/:id': () => ({ body: user({ fullName: 'Luis A. Pérez' }) }),
    })
    renderWithSession(<TeamTab canManage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Acciones para Luis Pérez' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Editar datos/ }))
    const edit = await screen.findByRole('dialog')
    const name = within(edit).getByDisplayValue('Luis Pérez')
    await userEvent.clear(name)
    await userEvent.type(name, 'Luis A. Pérez')
    await userEvent.click(within(edit).getByRole('button', { name: /Guardar cambios/ }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ fullName: 'Luis A. Pérez' }),
    )
  })

  it('S-2: si la invitación falla, el error se muestra en el diálogo (no falla en silencio)', async () => {
    stubApi({
      'GET /v1/users': () => ({ body: page([]) }),
      'POST /v1/users/invite': () => ({
        status: 402,
        body: {
          success: false,
          error: {
            code: 'PLAN_LIMIT',
            message: 'Tu plan permite 3 usuarios.',
            details: { resource: 'users', current: 3, limit: 3 },
          },
        },
      }),
    })
    renderWithSession(<TeamTab canManage />)
    await userEvent.click(await screen.findByRole('button', { name: /Invitar usuario/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Nombre completo'), 'Marta Ruiz')
    await userEvent.type(within(dialog).getByLabelText('Correo electrónico'), 'marta@sol.co')
    await userEvent.click(within(dialog).getByRole('button', { name: /Enviar invitación/ }))
    expect(
      await within(dialog).findByText(
        'Tu plan permite 3 usuarios. Puedes cambiarlo en Configuración › Facturación.',
      ),
    ).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('S-2: correo existente marca el campo; sin SMTP muestra el enlace para compartir', async () => {
    let attempt = 0
    stubApi({
      'GET /v1/users': () => ({ body: page([]) }),
      'POST /v1/users/invite': () => {
        attempt += 1
        if (attempt === 1) {
          return {
            status: 409,
            body: {
              success: false,
              error: { code: 'USER_ALREADY_EXISTS', message: 'Ya existe' },
            },
          }
        }
        return {
          status: 201,
          body: {
            user: user({ email: 'marta2@sol.co', fullName: 'Marta Ruiz', status: 'invited' }),
            emailSent: false,
            inviteUrl: 'http://localhost:5180/reset-password?token=abc&invite=1',
          },
        }
      },
    })
    renderWithSession(<TeamTab canManage />)
    await userEvent.click(await screen.findByRole('button', { name: /Invitar usuario/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Nombre completo'), 'Marta Ruiz')
    const email = within(dialog).getByLabelText('Correo electrónico')
    await userEvent.type(email, 'marta@sol.co')
    await userEvent.click(within(dialog).getByRole('button', { name: /Enviar invitación/ }))
    expect(await within(dialog).findByText('Ya existe un usuario con ese correo')).toBeTruthy()
    await userEvent.clear(email)
    await userEvent.type(email, 'marta2@sol.co')
    await userEvent.click(within(dialog).getByRole('button', { name: /Enviar invitación/ }))
    expect(await screen.findByText('Comparte el enlace de invitación')).toBeTruthy()
    expect(screen.getByText('http://localhost:5180/reset-password?token=abc&invite=1')).toBeTruthy()
  })

  it('S-4: un asesor ve el equipo sin acciones de gestión', async () => {
    stubApi({ 'GET /v1/users': () => ({ body: page([user({})]) }) })
    renderWithSession(<TeamTab canManage={false} />, { role: 'agent' })
    expect(await screen.findByText('Luis Pérez')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Invitar usuario/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Acciones para/ })).toBeNull()
  })
})
