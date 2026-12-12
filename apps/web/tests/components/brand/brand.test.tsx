import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BrandBanner, BrandIsotipo, BrandLogo, BrandWordmark } from '../../../src/components/brand'
import {
  BRAND_LOCKUPS,
  BRAND_NAME,
  fitTransform,
  ISO_GRID,
  ISOTIPO_BBOX,
  ISOTIPO_PARTS,
  ISOTIPO_SMALL_BBOX,
  ISOTIPO_SMALL_PARTS,
} from '../../../src/components/brand/geometry'

describe('geometría de la marca', () => {
  it('el edificio tiene sus tres tintas y el gris se pinta debajo del azul', () => {
    expect(ISOTIPO_PARTS.map((p) => p.ink)).toEqual(['gray', 'green', 'navy'])
    expect(ISOTIPO_SMALL_PARTS.map((p) => p.ink)).toEqual(['gray', 'green', 'navy'])
    const [x0, y0, x1, y1] = ISOTIPO_BBOX
    // El edificio del logo es casi cuadrado (cabe bien en una baldosa).
    expect((x1 - x0) / (y1 - y0)).toBeGreaterThan(0.85)
    expect((x1 - x0) / (y1 - y0)).toBeLessThan(1.1)
  })

  it('el isotipo pequeño está centrado y alineado a la retícula de 1,5 (medio píxel a 16 px)', () => {
    const [x0, y0, x1, y1] = ISOTIPO_SMALL_BBOX
    expect((x0 + x1) / 2).toBe(ISO_GRID / 2)
    expect((y0 + y1) / 2).toBe(ISO_GRID / 2)
    for (const p of ISOTIPO_SMALL_PARTS) {
      const nums = p.d.match(/\d+(\.\d+)?/g)?.map(Number) ?? []
      const offGrid = nums.filter((v) => v % 1.5 !== 0)
      expect(offGrid, p.ink).toEqual([])
    }
  })

  it('fitTransform centra una caja en la baldosa', () => {
    expect(fitTransform([3, 3, 45, 45], 0.875)).toBe('translate(0 0) scale(1)')
  })

  it('cada composición tiene una caja de tinta válida y las piezas esperadas', () => {
    for (const [layout, { viewBox, parts }] of Object.entries(BRAND_LOCKUPS)) {
      expect(viewBox[2], layout).toBeGreaterThan(0)
      expect(viewBox[3], layout).toBeGreaterThan(0)
      expect(parts.length, layout).toBeGreaterThan(0)
      // Claves únicas por pieza (rol + tinta).
      const keys = parts.map((p) => `${p.role}-${p.ink}`)
      expect(new Set(keys).size, layout).toBe(keys.length)
    }
    expect([...new Set(BRAND_LOCKUPS.horizontal.parts.map((p) => p.role))]).toEqual([
      'mark',
      'name',
      'descriptor',
    ])
    expect(BRAND_LOCKUPS.wordmark.parts.some((p) => p.role === 'descriptor')).toBe(false)
    // Logo completo: más ancho que alto (≈ 3:1); una línea, mucho más ancha.
    const full = BRAND_LOCKUPS.horizontal.viewBox
    const line = BRAND_LOCKUPS.line.viewBox
    expect(full[2] / full[3]).toBeGreaterThan(2.5)
    expect(full[2] / full[3]).toBeLessThan(3.5)
    expect(line[2] / line[3]).toBeGreaterThan(4)
  })
})

describe('componentes de marca', () => {
  it('BrandLogo se anuncia como «Bizzgrowth ARM» y elige la versión según el alto', () => {
    expect(BRAND_NAME).toBe('Bizzgrowth ARM')
    const { rerender } = render(<BrandLogo size="sm" />)
    const small = screen.getByRole('img', { name: 'Bizzgrowth ARM' })
    expect(small.getAttribute('viewBox')).toBe(BRAND_LOCKUPS.line.viewBox.join(' '))
    rerender(<BrandLogo size="lg" />)
    const large = screen.getByRole('img', { name: 'Bizzgrowth ARM' })
    expect(large.getAttribute('viewBox')).toBe(BRAND_LOCKUPS.horizontal.viewBox.join(' '))
    expect(large.getAttribute('height')).toBe('64')
  })

  it('BrandWordmark y BrandIsotipo (simplificado a tamaño pequeño, completo a tamaño grande)', () => {
    const { container } = render(
      <>
        <BrandWordmark line size={24} />
        <BrandIsotipo title="Inicio" size={32} />
        <BrandIsotipo title="Grande" size={96} variant="plain" />
      </>,
    )
    expect(screen.getByRole('img', { name: 'Bizzgrowth ARM' })).toBeTruthy()
    const small = screen.getByRole('img', { name: 'Inicio' })
    expect(small.querySelector('rect')).toBeTruthy()
    expect(small.innerHTML).toContain(ISOTIPO_SMALL_PARTS[0]?.d)
    const big = screen.getByRole('img', { name: 'Grande' })
    expect(big.querySelector('rect')).toBeNull()
    expect(big.innerHTML).toContain(ISOTIPO_PARTS[2]?.d.slice(0, 40))
    expect(container.querySelectorAll('svg')).toHaveLength(3)
  })

  it('BrandBanner: titular como h1, foto prioritaria con srcset AVIF/WebP y contenido extra', () => {
    const { container } = render(
      <BrandBanner title="Encuentra tu casa" subtitle="Venta y arriendo">
        <button type="button">Buscar</button>
      </BrandBanner>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Encuentra tu casa' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Buscar' })).toBeTruthy()
    const img = container.querySelector('img')
    expect(img?.getAttribute('fetchpriority')).toBe('high')
    expect(img?.getAttribute('loading')).toBe('eager')
    const sources = [...container.querySelectorAll('source')].map((s) => s.getAttribute('type'))
    expect(sources).toEqual(['image/avif', 'image/webp'])
    expect(container.querySelector('source')?.getAttribute('srcset')).toContain(
      '/brand/banner/medellin-noche-640.avif 640w',
    )
  })
})
