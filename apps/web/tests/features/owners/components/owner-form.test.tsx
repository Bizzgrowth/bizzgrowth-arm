import type { OwnerCreateInput, OwnerDetail } from '@inmobiliaria/contracts'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OwnerFormFields } from '../../../../src/features/owners/components/owner-form'
import { ownerPatch } from '../../../../src/features/owners/components/owner-form-dialog'

function setup() {
  const onSubmit = vi.fn<(values: OwnerCreateInput) => void>()
  render(
    <>
      <OwnerFormFields formId="owner-form" onSubmit={(v) => onSubmit(v)} />
      <button type="submit" form="owner-form">
        Enviar
      </button>
    </>,
  )
  return { user: userEvent.setup(), onSubmit }
}

const phoneRows = () => screen.getByRole('list', { name: 'Teléfonos adicionales' })

describe('Editor de teléfonos del propietario (O-2)', () => {
  it('agrega, completa y quita teléfonos; emite E.164 con +57', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Nombre'), 'Jorge Londoño')
    await user.type(screen.getByLabelText('Teléfono principal'), '3006541234')

    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    expect(within(phoneRows()).getAllByRole('listitem')).toHaveLength(2)

    await user.type(screen.getByLabelText('Etiqueta del teléfono 1'), 'Oficina')
    await user.type(screen.getByLabelText('Número del teléfono 1'), '604 444 5566')
    await user.type(screen.getByLabelText('Etiqueta del teléfono 2'), 'Esposa')
    await user.type(screen.getByLabelText('Número del teléfono 2'), '3114443322')

    await user.click(screen.getByRole('button', { name: 'Quitar teléfono 1' }))
    await waitFor(() => expect(within(phoneRows()).getAllByRole('listitem')).toHaveLength(1))

    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const values = onSubmit.mock.calls[0]?.[0]
    expect(values?.phone).toBe('+573006541234')
    expect(values?.contactPhones).toEqual([{ label: 'Esposa', phone: '+573114443322' }])
    expect(values?.contactPreference).toEqual(['whatsapp'])
  })

  it('valida etiqueta vacía y número inválido en cada fila', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Nombre'), 'Luz Marina')
    await user.type(screen.getByLabelText('Teléfono principal'), '3207771122')
    await user.click(screen.getByRole('button', { name: 'Agregar' }))
    await user.type(screen.getByLabelText('Número del teléfono 1'), '123')

    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText('Etiqueta requerida')).toBeTruthy()
    expect(screen.getByText(/Número de teléfono inválido/)).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('el indicativo se elige aparte y no cuenta dentro de los 10 dígitos (O-1)', async () => {
    const { user, onSubmit } = setup()
    await user.type(screen.getByLabelText('Nombre'), 'Ana Pérez')
    const [country] = screen.getAllByLabelText('Indicativo del país')
    if (!country) throw new Error('sin selector de indicativo')
    await user.selectOptions(country, '52')
    await user.type(screen.getByLabelText('Teléfono principal'), '5512345678')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0]?.[0].phone).toBe('+525512345678')
  })
})

describe('ownerPatch()', () => {
  const owner: OwnerDetail = {
    id: '00000000-0000-4000-8000-000000000001',
    tenantId: '00000000-0000-4000-8000-000000000002',
    name: 'Jorge',
    phone: '+573006541234',
    email: null,
    contactPhones: [{ label: 'Oficina', phone: '+576044445566' }],
    contactPreference: ['whatsapp', 'call'],
    availabilityNotes: null,
    requiresVisitApproval: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    availability: [],
    properties: [],
  }

  it('solo envía los campos que cambiaron', () => {
    expect(
      ownerPatch(owner, {
        name: 'Jorge',
        phone: '+573006541234',
        email: null,
        contactPhones: [{ label: 'Oficina', phone: '+576044445566' }],
        contactPreference: ['call', 'whatsapp'],
        availabilityNotes: null,
        requiresVisitApproval: true,
      }),
    ).toEqual({ requiresVisitApproval: true })
  })
})
