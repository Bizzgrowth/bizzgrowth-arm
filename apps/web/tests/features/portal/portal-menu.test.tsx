import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { PortalHeader } from '@/features/portal/portal-chrome'
import { PortalMenuButton } from '@/features/portal/portal-menu'
import { renderWithRouter } from '../../support/utils'

/*
 * Menú del portal (Inmuebles y solicitud para inmobiliarias). En móvil y
 * tableta es un botón ☰ accesible (patrón «disclosure»): `aria-expanded`, foco al primer enlace,
 * Escape y toque fuera cierran y el foco vuelve al botón.
 */

const hrefs = (el: HTMLElement) =>
  within(el)
    .getAllByRole('link')
    .map((a) => [a.textContent, a.getAttribute('href')])

describe('menú ☰ del portal', () => {
  it('abre y cierra con aria-expanded, foco al primer enlace y Escape devuelve el foco', async () => {
    const user = userEvent.setup()
    render(<PortalMenuButton page="inmuebles" />)
    const button = screen.getByRole('button', { name: 'Menú' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull()

    await user.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const panel = screen.getByRole('navigation', { name: 'Menú principal' })
    expect(button.getAttribute('aria-controls')).toBe(panel.parentElement?.id)
    const links = within(panel).getAllByRole('link')
    expect(document.activeElement).toBe(links[0])
    // «Inmuebles» es la página actual.
    expect(hrefs(panel)).toEqual([
      ['Inmuebles', '/'],
      // Último y destacado, para inmobiliarias.
      ['Publica con nosotros', '/publica-con-nosotros'],
    ])
    expect(links[0]?.getAttribute('aria-current')).toBe('page')

    await user.keyboard('{Escape}')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('un toque fuera lo cierra', async () => {
    const user = userEvent.setup()
    render(
      <div>
        <p>afuera</p>
        <PortalMenuButton />
      </div>,
    )
    await user.click(screen.getByRole('button', { name: 'Menú' }))
    expect(screen.getByRole('navigation', { name: 'Menú principal' })).toBeTruthy()
    fireEvent.pointerDown(screen.getByText('afuera'))
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull()
  })
})

describe('cabecera del portal con menú', () => {
  it('enlaces en línea (escritorio) con la página actual marcada, y el botón ☰', async () => {
    await renderWithRouter(<PortalHeader overlay page="inmuebles" />)
    const nav = await screen.findByRole('navigation', { name: 'Principal' })
    expect(hrefs(nav).map(([label]) => label)).toEqual(['Inmuebles'])
    expect(within(nav).getByRole('link', { name: 'Inmuebles' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('button', { name: 'Menú' })).toBeTruthy()
    // «Publica con nosotros» visible (texto corto entre 1024 y 1279 px; nombre completo).
    expect(screen.getByRole('link', { name: 'Publica con nosotros' }).getAttribute('href')).toBe(
      '/publica-con-nosotros',
    )
  })
})
