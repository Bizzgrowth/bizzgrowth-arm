import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PublicListItem } from '../../../src/features/public-catalog/api'
import { FeaturedCollage } from '../../../src/features/public-catalog/featured-collage'

const item = (n: number) =>
  ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    title: `Casa ${n}`,
    operationType: 'sale',
    isForSale: true,
    isForRent: false,
    isFeatured: n === 1,
    price: 500_000_000,
    rentPrice: null,
    currency: 'COP',
    zone: 'Laureles',
    city: 'Medellín',
    images: [`/media/seed/casa-${n}.webp`],
    coverVariants: [],
    coverThumbUrl: null,
  }) as unknown as PublicListItem

describe('collage de destacadas del catálogo', () => {
  it('cada punto del carrusel es un objetivo de 24 × 24 px con la marca pequeña dentro', () => {
    render(<FeaturedCollage slug="andina" items={[item(1), item(2), item(3)]} showPrices />)
    const dots = screen.getAllByRole('button', { name: /Ver destacado/ })
    expect(dots).toHaveLength(3)
    for (const dot of dots) {
      expect(dot.className).toMatch(/\bh-6\b/)
      expect(dot.className).toMatch(/\bmin-w-6\b/)
      expect(dot.querySelector('span[aria-hidden="true"]')).not.toBeNull()
    }
    expect(dots[0]?.getAttribute('aria-current')).toBe('true')
    // Solo la tarjeta del frente lleva textos (las de atrás son decorativas: solo la foto).
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getAllByText('Destacado')).toHaveLength(1)
  })

  it('el precio va en la serif de la marca (sin Plus Jakarta Sans en lo público)', () => {
    render(<FeaturedCollage slug="andina" items={[item(1), item(2)]} showPrices />)
    const price = screen.getAllByText(/500/)[0]
    expect(price?.closest('p')?.className).toContain('font-serif')
  })
})
