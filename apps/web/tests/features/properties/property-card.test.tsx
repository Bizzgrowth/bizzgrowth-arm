import type { PropertyListItem } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { PropertyCard } from '../../../src/features/properties/components/property-card'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/* Tarjeta del panel — parqueaderos y depósitos (cuarto útil) solo si tiene. */

const row = properties[0]
if (!row) throw new Error('falta la propiedad de ejemplo')
const { description: _d, ...rest } = row
const item = (over: Partial<PropertyListItem> = {}): PropertyListItem => ({
  ...rest,
  owner: null,
  galleryThumbs: [],
  assistantShownCount: 0,
  ...over,
})

const facts = async (p: PropertyListItem) => {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  await renderWithRouter(
    <TooltipProvider>
      <PropertyCard property={p} />
    </TooltipProvider>,
    { queryClient },
  )
  return within(await screen.findByRole('list', { name: 'Características' }))
}

describe('tarjeta de propiedad del panel', () => {
  it('muestra «1 depósito» junto a los parqueaderos', async () => {
    const list = await facts(item({ parkingSpots: 2, storageRooms: 1 }))
    const parking = list.getByTitle('Parqueaderos')
    const storage = list.getByTitle('Depósitos')
    expect(parking.textContent).toBe('2parqueaderos')
    expect(storage.textContent).toBe('1depósito')
    expect(parking.nextElementSibling).toBe(storage)
  })

  it('sin parqueaderos ni depósitos (0) no los muestra', async () => {
    const list = await facts(item({ parkingSpots: 0, storageRooms: 0 }))
    expect(list.queryByTitle('Parqueaderos')).toBeNull()
    expect(list.queryByTitle('Depósitos')).toBeNull()
  })
})
