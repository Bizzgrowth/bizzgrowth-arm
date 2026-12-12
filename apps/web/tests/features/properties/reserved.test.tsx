import { canChangePropertyStatus, type PropertyDetail } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PropertyActions } from '@/features/properties/components/property-actions'
import { PropertyStatusBadge } from '@/features/properties/components/property-bits'
import { ReservedNotice } from '@/features/properties/components/reserved-notice'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/* «Reservada» en el panel (insignia, menú de estado y aviso de la ficha). */

const row = properties[0]
if (!row) throw new Error('falta la propiedad de ejemplo')
const detail = (over: Partial<PropertyDetail> = {}): PropertyDetail => ({
  ...row,
  owner: { id: 'o1', name: 'Luz Marina', phone: '+573207771122' },
  contactForVisitsUser: null,
  assistantMedia: [],
  ...over,
})

async function openStatusMenu(status: PropertyDetail['status']) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  const p = detail({ status })
  await renderWithRouter(<PropertyActions property={p} />, { queryClient })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Más acciones' }))
  return screen.findByRole('menuitemradio', { name: /Reservada/ })
}

describe('regla de transición (contracts)', () => {
  it('a Reservada solo desde Activa; desde Reservada a cualquier estado', () => {
    expect(canChangePropertyStatus('active', 'reserved')).toBe(true)
    for (const from of ['inactive', 'sold', 'rented'] as const) {
      expect(canChangePropertyStatus(from, 'reserved')).toBe(false)
      expect(canChangePropertyStatus(from, 'active')).toBe(true)
    }
    for (const to of ['active', 'inactive', 'sold', 'rented'] as const) {
      expect(canChangePropertyStatus('reserved', to)).toBe(true)
    }
    expect(canChangePropertyStatus('active', 'sold')).toBe(true)
  })
})

describe('panel: estado «Reservada»', () => {
  it('insignia «Reservada»', async () => {
    await renderWithRouter(<PropertyStatusBadge status="reserved" />)
    expect(await screen.findByText('Reservada')).toBeTruthy()
  })

  it('menú de estado: Reservada habilitada desde Activa', async () => {
    const item = await openStatusMenu('active')
    expect(item.getAttribute('aria-disabled')).not.toBe('true')
  })

  it('menú de estado: Reservada deshabilitada desde Vendida, con el motivo', async () => {
    const item = await openStatusMenu('sold')
    expect(item.getAttribute('aria-disabled')).toBe('true')
    expect(within(item).getByText('solo desde Activa')).toBeTruthy()
  })

  it('aviso de la ficha: qué cambia y el teléfono del propietario', async () => {
    await renderWithRouter(<ReservedNotice property={detail({ status: 'reserved' })} />)
    const notice = await screen.findByRole('region', { name: 'Propiedad reservada' })
    expect(within(notice).getByText(/no agenda visitas/)).toBeTruthy()
    expect(within(notice).getByText('Luz Marina')).toBeTruthy()
    expect(within(notice).getByRole('link').getAttribute('href')).toBe('tel:+573207771122')
  })

  it('sin aviso si no está reservada', async () => {
    const { container } = await renderWithRouter(<ReservedNotice property={detail()} />)
    expect(container.querySelector('[aria-label="Propiedad reservada"]')).toBeNull()
  })
})
