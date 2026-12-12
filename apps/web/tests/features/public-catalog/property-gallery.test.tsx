import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PropertyGallery } from '../../../src/features/public-catalog/property-gallery'

const images = Array.from({ length: 6 }, (_, i) => `/media/t/f${i}/image.webp`)
const variants = Object.fromEntries(
  images.map((src) => [
    src,
    [320, 640].map((w) => ({ url: src.replace('.webp', `-${w}.webp`), width: w, height: w })),
  ]),
)
const secondaries = () =>
  screen
    .getAllByRole('button', { name: /^Ver foto \d de 6$/ })
    .map((b) => b.querySelector('img') as HTMLImageElement)

describe('galería de la ficha pública', () => {
  it('la principal va con prioridad alta y las secundarias esperan a que llegue', () => {
    render(<PropertyGallery images={images} title="Casa" variants={variants} />)
    const main = screen.getByRole('img', { name: 'Casa' })
    expect(main.getAttribute('fetchpriority')).toBe('high')
    expect(secondaries()).toHaveLength(4)
    for (const img of secondaries()) {
      expect(img.getAttribute('src')).toBeNull()
      expect(img.getAttribute('srcset')).toBeNull()
      expect(img.getAttribute('fetchpriority')).toBe('low')
    }
    fireEvent.load(main)
    for (const img of secondaries()) {
      expect(img.getAttribute('src')).toMatch(/image\.webp$/)
      expect(img.getAttribute('srcset')).toContain('320w')
    }
  })

  it('si la principal falla, las secundarias no se quedan esperando', () => {
    render(<PropertyGallery images={images} title="Casa" variants={variants} />)
    fireEvent.error(screen.getByRole('img', { name: 'Casa' }))
    expect(secondaries().every((img) => img.getAttribute('src'))).toBe(true)
  })
})
