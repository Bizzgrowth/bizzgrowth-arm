import type { MouseEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backToListing, LISTING_HREF } from '@/features/public-catalog/back-to-listing'

/* «Volver a los inmuebles» de la ficha vuelve al listado tal como estaba. */

function click(over: Partial<MouseEvent<HTMLAnchorElement>> = {}) {
  const e = {
    button: 0,
    preventDefault: vi.fn(),
    ...over,
  } as unknown as MouseEvent<HTMLAnchorElement>
  backToListing(e)
  return e
}

function referrer(value: string) {
  Object.defineProperty(document, 'referrer', { value, configurable: true })
}

afterEach(() => referrer(''))

describe('volver de la ficha al listado', () => {
  it('desde el listado del sitio: atrás en el historial (filtros, página y posición intactos)', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(3)
    referrer(`${window.location.origin}/?city=Medell%C3%ADn&page=2`)
    expect(click().preventDefault).toHaveBeenCalled()
    expect(back).toHaveBeenCalled()
  })

  it('entrada directa u otro sitio: el enlace normal al listado del portal', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    referrer('https://www.google.com/')
    expect(click().preventDefault).not.toHaveBeenCalled()
    referrer('')
    expect(click().preventDefault).not.toHaveBeenCalled()
    expect(back).not.toHaveBeenCalled()
    expect(LISTING_HREF).toBe('/#propiedades')
  })
})
