import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PortalCard } from '@/features/portal/portal-card'
import { getSaved, resetSavedStoreForTests, SAVED_STORAGE_KEY } from '@/features/saved/saved-store'
import { portalItem } from '../../support/portal-item'

beforeEach(() => {
  resetSavedStoreForTests()
  document.querySelector('[data-public-toast]')?.remove()
})

/** El aviso se escribe en el siguiente cuadro la primera vez (región `aria-live` nueva). */
async function toast() {
  await act(() => new Promise((r) => requestAnimationFrame(() => r(null))))
  return document.querySelector('[data-public-toast]')?.textContent ?? ''
}

describe('corazón "Guardar" en la tarjeta del portal', () => {
  it('guarda sin navegar: no está dentro del enlace y el clic no llega a él', async () => {
    render(
      <ul>
        <PortalCard property={portalItem()} />
      </ul>,
    )
    const heart = screen.getByRole('button', { name: /^Guardar: Apartamento en Laureles/ })
    expect(heart.getAttribute('aria-pressed')).toBe('false')
    expect(heart.closest('a')).toBeNull()
    const link = screen.getByRole('link', { name: /Apartamento/ })
    const followed = vi.fn()
    link.addEventListener('click', followed)

    fireEvent.click(heart)

    expect(followed).not.toHaveBeenCalled()
    expect(heart.getAttribute('aria-pressed')).toBe('true')
    expect(heart.textContent).toMatch(/^Quitar de guardados: /)
    expect(await toast()).toMatch(/Guardado/)
    // Instantánea mínima: sin precio ni contacto.
    const raw = localStorage.getItem(SAVED_STORAGE_KEY) ?? ''
    expect(JSON.parse(raw)[0]).toMatchObject({
      id: portalItem().id,
      slug: 'andina-propiedades',
      snap: { title: 'Apartamento en Laureles', city: 'Medellín', cover: '/media/a-thumb.webp' },
    })
    expect(raw).not.toMatch(/400000000|\+573001112233/)
  })

  it('quitar avisa con "Deshacer", que lo devuelve', async () => {
    render(
      <ul>
        <PortalCard property={portalItem()} />
      </ul>,
    )
    const heart = screen.getByRole('button', { name: /^Guardar/ })
    fireEvent.click(heart)
    fireEvent.click(heart)
    expect(getSaved()).toEqual([])
    expect(heart.getAttribute('aria-pressed')).toBe('false')
    await toast()
    const region = document.querySelector<HTMLElement>('[data-public-toast]')
    if (!region) throw new Error('sin aviso')
    expect(region.textContent).toMatch(/Quitado de guardados/)
    fireEvent.click(within(region).getByRole('button', { name: 'Deshacer' }))
    expect(getSaved()).toHaveLength(1)
    expect(heart.getAttribute('aria-pressed')).toBe('true')
  })

  it('también en la vista Lista y sincronizado entre tarjetas del mismo inmueble', () => {
    render(
      <ul>
        <PortalCard property={portalItem()} layout="row" />
        <PortalCard property={portalItem()} />
      </ul>,
    )
    const [row, card] = screen.getAllByRole('button', { name: /^Guardar/ })
    if (!row || !card) throw new Error('faltan corazones')
    fireEvent.click(row)
    expect(card.getAttribute('aria-pressed')).toBe('true')
  })
})
