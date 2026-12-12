import type { PortalListItem } from '@inmobiliaria/contracts'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PortalVirtualGrid from '@/features/portal/portal-virtual-grid'

/*
 * happy-dom no maqueta (todo mide 0): se simula que cada fila mide 400 px de alto (el
 * virtualizador lee `offsetHeight`) en una ventana de 1024 × 768. Basta para comprobar la lógica: solo se pintan las filas cercanas y cada
 * tarjeta anuncia su posición.
 */
beforeEach(() => {
  // El ResizeObserver de happy-dom informa tamaños 0: sin él, cada fila se mide al montarse.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const item = (i: number): PortalListItem => ({
  id: `7a3e5c1d-2b4f-4e6a-8c9d-${String(i).padStart(12, '0')}`,
  propertyCode: `PROP-${i}`,
  title: `Apartamento ${i}`,
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: true,
  isForRent: false,
  price: 400_000_000,
  rentPrice: null,
  adminFee: null,
  currency: 'COP',
  city: 'Medellín',
  state: 'Antioquia',
  zone: 'Laureles',
  latitude: null,
  longitude: null,
  locationPrecision: 'approximate',
  bedrooms: 2,
  bathrooms: 1,
  parkingSpots: 0,
  storageRooms: 0,
  reserved: false,
  totalArea: 70,
  builtArea: null,
  stratum: 4,
  yearBuilt: null,
  amenities: [],
  images: [],
  isFeatured: false,
  updatedAt: new Date().toISOString(),
  coverThumbUrl: null,
  coverVariants: [],
  galleryThumbs: [],
  tenant: {
    name: 'Andina Propiedades',
    slug: 'andina-propiedades',
    logoUrl: null,
    contactPhone: null,
    contactChannel: null,
    showPrices: true,
    whatsappMessage: null,
  },
})

describe('rejilla virtualizada del portal', () => {
  const items = Array.from({ length: 300 }, (_, i) => item(i + 1))

  it('pinta solo las filas cercanas a la pantalla, no los 300 inmuebles', () => {
    render(<PortalVirtualGrid items={items} layout="card" rowEstimate={400} />)
    const cards = screen.getAllByRole('listitem').filter((el) => el.hasAttribute('aria-posinset'))
    expect(cards.length).toBeGreaterThan(0)
    expect(cards.length).toBeLessThan(40)
  })

  it('cada tarjeta es un elemento de la lista con su posición y el total', () => {
    render(<PortalVirtualGrid items={items} layout="row" rowEstimate={180} />)
    const list = screen.getAllByRole('list')[0]
    expect(list).toBeDefined()
    const first = screen.getAllByRole('listitem').find((el) => el.hasAttribute('aria-posinset'))
    expect(first?.getAttribute('aria-posinset')).toBe('1')
    expect(first?.getAttribute('aria-setsize')).toBe('300')
    // Enlaza a la ficha (la tarjeta completa es el enlace).
    expect(screen.getAllByRole('link', { name: /Apartamento 1$/ })[0]).toBeDefined()
  })
})
