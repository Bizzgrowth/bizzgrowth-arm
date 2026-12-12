import type { PublicProperty } from '@inmobiliaria/contracts'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertyActions } from '@/features/saved/property-actions'
import { isSaved, resetSavedStoreForTests } from '@/features/saved/saved-store'
import { portalItem } from '../../support/portal-item'

const {
  tenant: _t,
  coverThumbUrl: _c,
  coverVariants: _v,
  galleryThumbs: _g,
  ...base
} = portalItem()
const property: PublicProperty = {
  ...base,
  description: 'Luminoso',
  address: null,
  videos: [],
  media: [],
}
const url = `${window.location.origin}/p/andina-propiedades/propiedades/${property.id}`

function setPointer(coarse: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      matches: q.includes('coarse') ? coarse : false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

beforeEach(() => {
  resetSavedStoreForTests()
  document.querySelector('[data-public-toast]')?.remove()
})

describe('ficha pública: Guardar y Compartir', () => {
  it('"Guardar" de la ficha guarda con su instantánea y cambia a "Quitar de guardados"', () => {
    render(<PropertyActions property={property} slug="andina-propiedades" />)
    const save = screen.getByRole('button', { name: 'Guardar' })
    fireEvent.click(save)
    expect(isSaved(property.id)).toBe(true)
    expect(
      screen.getByRole('button', { name: 'Quitar de guardados' }).getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('móvil con navigator.share: hoja nativa con título y URL canónica', async () => {
    setPointer(true)
    const share = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    render(<PropertyActions property={property} slug="andina-propiedades" />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: property.title, url }))
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull()
  })

  it('sin navigator.share: menú con WhatsApp (wa.me con texto y URL) y "Copiar enlace"', async () => {
    setPointer(true)
    const writeText = vi.fn().mockResolvedValue(undefined)
    const nav = Object.create(navigator)
    Object.defineProperty(nav, 'share', { value: undefined })
    Object.defineProperty(nav, 'clipboard', { value: { writeText } })
    vi.stubGlobal('navigator', nav)
    render(<PropertyActions property={property} slug="andina-propiedades" />)
    const trigger = screen.getByRole('button', { name: 'Compartir' })
    fireEvent.click(trigger)
    const wa = await screen.findByRole('link', { name: 'WhatsApp' })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const href = new URL(wa.getAttribute('href') ?? '')
    expect(href.origin).toBe('https://wa.me')
    expect(href.searchParams.get('text')).toBe(`Mira este inmueble: ${property.title} ${url}`)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar enlace' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(url))
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
    expect(document.querySelector('[data-public-toast]')?.textContent).toMatch('Enlace copiado')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('escritorio (aunque exista navigator.share): el menú; Escape lo cierra', async () => {
    setPointer(false)
    const share = vi.fn()
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    render(<PropertyActions property={property} slug="andina-propiedades" />)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    await screen.findByRole('link', { name: 'WhatsApp' })
    expect(share).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull())
  })
})
