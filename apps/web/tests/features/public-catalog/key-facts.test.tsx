import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { properties } from '@/mocks/handlers/public/catalog-data'
import {
  KeyFacts,
  keyFactsOf,
  technicalSheetOf,
} from '../../../src/features/public-catalog/key-facts'

/* ficha pública — depósitos junto a parqueaderos y sin datos en 0. */

const sample = properties[0]
if (!sample) throw new Error('falta la propiedad de ejemplo')
const p = (over: Partial<typeof sample> = {}) => ({ ...sample, ...over })

describe('datos clave de la ficha pública', () => {
  it('muestra «1 depósito» con ícono, justo después de los parqueaderos', () => {
    render(<KeyFacts p={p({ parkingSpots: 2, storageRooms: 1 })} />)
    const list = screen.getByRole('list', { name: 'Datos clave' })
    const items = within(list).getAllByRole('listitem')
    const labels = items.map((li) => li.textContent)
    expect(labels).toContain('1depósito')
    expect(labels.indexOf('1depósito')).toBe(labels.indexOf('2parqueaderos') + 1)
    expect(items.at(-1)?.querySelector('svg')).toBeTruthy()
    render(<KeyFacts p={p({ storageRooms: 3 })} />)
    expect(screen.getByText('depósitos')).toBeTruthy()
  })

  it('oculta habitaciones, baños, parqueaderos y depósitos en 0 o sin dato', () => {
    const facts = keyFactsOf(
      p({ bedrooms: 0, bathrooms: 0, parkingSpots: 0, storageRooms: 0, builtArea: 80 }),
    )
    expect(facts.map((f) => f.label)).toEqual(['construidos'])
    const none = keyFactsOf(
      p({
        bedrooms: null,
        bathrooms: null,
        parkingSpots: null,
        storageRooms: 0,
        builtArea: null,
        totalArea: null,
      }),
    )
    expect(none).toEqual([])
    const { container } = render(
      <KeyFacts
        p={p({
          bedrooms: 0,
          bathrooms: 0,
          parkingSpots: 0,
          storageRooms: 0,
          builtArea: null,
          totalArea: null,
        })}
      />,
    )
    expect(container.innerHTML).toBe('')
  })
})

describe('ficha técnica (Detalles)', () => {
  const labels = (over: Partial<typeof sample>) =>
    technicalSheetOf(p(over), true).map((f) => `${f.label}: ${f.value}`)

  it('lista «Depósitos: 1» junto a «Parqueaderos»', () => {
    const rows = labels({ parkingSpots: 1, storageRooms: 1 })
    expect(rows.indexOf('Depósitos: 1')).toBe(rows.indexOf('Parqueaderos: 1') + 1)
  })

  it('sin «Parqueaderos: 0» ni «Depósitos: 0»', () => {
    const rows = labels({ parkingSpots: 0, storageRooms: 0 })
    expect(rows.some((r) => r.startsWith('Parqueaderos'))).toBe(false)
    expect(rows.some((r) => r.startsWith('Depósitos'))).toBe(false)
  })
})
