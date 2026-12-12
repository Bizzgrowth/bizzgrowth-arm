import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Pencil } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActionContextMenu,
  ActionDropdownMenu,
  type ActionMenuEntry,
  tidyEntries,
} from '../../../src/components/ui/action-menu'

/*
 * Menú contextual propio (`components/ui/context-menu.tsx`) y menú de acciones
 * declarativo (`action-menu.tsx`): mismo contenido en el «⋯» y en el clic derecho, sin el menú
 * del navegador dentro del disparador y con él fuera.
 */

const onEdit = vi.fn()
const onStatus = vi.fn()
const ENTRIES = tidyEntries([
  { type: 'item', id: 'edit', icon: <Pencil />, label: 'Editar', onSelect: onEdit },
  { type: 'separator', id: 's1' },
  { type: 'label', id: 'l', label: 'Estado' },
  {
    type: 'radio',
    id: 'status',
    value: 'a',
    onValueChange: onStatus,
    options: [
      { value: 'a', label: 'Activa' },
      { value: 'b', label: 'Vendida', disabled: true, hint: 'no se puede' },
    ],
  },
])

function Area({ entries = ENTRIES }: { entries?: ActionMenuEntry[] }) {
  return (
    <>
      <p>Fuera del área</p>
      <ActionContextMenu entries={entries}>
        <article aria-label="Tarjeta">
          <a href="/x">Título de la tarjeta</a>
          <ActionDropdownMenu entries={entries} trigger={<button type="button">⋯</button>} />
        </article>
      </ActionContextMenu>
    </>
  )
}

const card = () => screen.getByRole('article', { name: 'Tarjeta' })
// En happy-dom todo mide 0 px y Floating UI marca el menú contextual como oculto
// (`visibility: hidden`): se leen los ítems del DOM en lugar de por accesibilidad.
const names = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role^="menuitem"]')].map((el) => el.textContent)

afterEach(() => {
  onEdit.mockReset()
  onStatus.mockReset()
  window.getSelection()?.removeAllRanges()
})

describe('tidyEntries', () => {
  it('quita separadores sobrantes y etiquetas sin contenido', () => {
    const out = tidyEntries([
      { type: 'separator', id: 'a' },
      false,
      { type: 'item', id: 'x', label: 'X' },
      { type: 'separator', id: 'b' },
      { type: 'separator', id: 'c' },
      { type: 'label', id: 'l', label: 'Vacía' },
      { type: 'separator', id: 'd' },
      { type: 'item', id: 'y', label: 'Y' },
      { type: 'separator', id: 'e' },
      { type: 'label', id: 'l2', label: 'Al final' },
    ])
    expect(out.map((e) => e.id)).toEqual(['x', 'b', 'y'])
  })
})

describe('clic derecho propio', () => {
  it('abre el menú (en vez del del navegador) con las mismas opciones que el «⋯»', async () => {
    render(<Area />)
    const notPrevented = fireEvent.contextMenu(card(), { clientX: 40, clientY: 50 })
    expect(notPrevented).toBe(false)
    const menu = await screen.findByRole('menu')
    const fromContext = names(menu)
    expect(fromContext).toEqual(['Editar', 'Activa', 'Vendidano se puede'])
    expect(within(menu).getByText('Estado')).toBeTruthy()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: '⋯' }))
    expect(names(await screen.findByRole('menu'))).toEqual(fromContext)
  })

  it('fuera del disparador, el clic derecho sigue siendo el del navegador', () => {
    render(<Area />)
    expect(fireEvent.contextMenu(screen.getByText('Fuera del área'))).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('las acciones se ejecutan y respetan lo deshabilitado', async () => {
    render(<Area />)
    fireEvent.contextMenu(card(), { clientX: 10, clientY: 10 })
    const menu = await screen.findByRole('menu')
    const vendida = within(menu).getByRole('menuitemradio', { name: /Vendida/ })
    expect(vendida.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Editar' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('con texto seleccionado dentro, deja el menú del navegador (copiar)', () => {
    render(<Area />)
    const range = document.createRange()
    range.selectNodeContents(screen.getByText('Título de la tarjeta'))
    window.getSelection()?.addRange(range)
    expect(fireEvent.contextMenu(card())).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('sin entradas no intercepta nada', () => {
    render(<Area entries={[]} />)
    expect(fireEvent.contextMenu(card())).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByRole('button', { name: '⋯' })).toBeNull()
  })

  it('el clic derecho dentro del «⋯» abierto no abre el contextual encima', async () => {
    render(<Area />)
    await userEvent.click(screen.getByRole('button', { name: '⋯' }))
    const menu = await screen.findByRole('menu')
    expect(fireEvent.contextMenu(within(menu).getByRole('menuitem', { name: 'Editar' }))).toBe(
      false,
    )
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })
})

describe('teclado y táctil', () => {
  it('Mayús+F10 sobre el elemento enfocado abre el menú y Escape lo cierra', async () => {
    render(<Area />)
    const link = screen.getByRole('link', { name: 'Título de la tarjeta' })
    link.focus()
    fireEvent.keyDown(link, { key: 'F10', shiftKey: true })
    expect(await screen.findByRole('menu')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('la tecla de menú también lo abre', async () => {
    render(<Area />)
    const link = screen.getByRole('link', { name: 'Título de la tarjeta' })
    link.focus()
    const notPrevented = fireEvent.keyDown(link, { key: 'ContextMenu' })
    expect(notPrevented).toBe(false)
    expect(await screen.findByRole('menu')).toBeTruthy()
  })

  it('F10 sin Mayús no hace nada', () => {
    render(<Area />)
    const link = screen.getByRole('link', { name: 'Título de la tarjeta' })
    expect(fireEvent.keyDown(link, { key: 'F10' })).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('pulsación larga en táctil abre el mismo menú', async () => {
    vi.useFakeTimers()
    try {
      render(<Area />)
      fireEvent.pointerDown(card(), { pointerType: 'touch', clientX: 20, clientY: 30 })
      act(() => {
        vi.advanceTimersByTime(750)
      })
    } finally {
      vi.useRealTimers()
    }
    expect(names(await screen.findByRole('menu'))).toEqual([
      'Editar',
      'Activa',
      'Vendidano se puede',
    ])
  })

  it('al levantar el dedo tras la pulsación larga no elige la opción que quedó debajo', async () => {
    vi.useFakeTimers()
    let target: HTMLElement
    try {
      render(<Area />)
      // Con el menú (modal) abierto, el resto queda aria-hidden: se guarda la tarjeta antes.
      target = card()
      fireEvent.pointerDown(target, { pointerType: 'touch', clientX: 20, clientY: 30 })
      act(() => {
        vi.advanceTimersByTime(750)
      })
    } finally {
      vi.useRealTimers()
    }
    const menu = await screen.findByRole('menu')
    const edit = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent === 'Editar',
    )
    if (!edit) throw new Error('sin «Editar»')
    // Captura táctil: el `pointerup` va a la tarjeta y el `click` cae en el ítem bajo el dedo.
    fireEvent.pointerUp(target, { pointerType: 'touch' })
    fireEvent.click(edit)
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeTruthy()
    // Un toque posterior (ya con el dedo arriba) sí elige.
    await new Promise((r) => setTimeout(r, 450))
    fireEvent.click(edit)
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('un toque corto no abre nada (el clic sigue normal)', () => {
    vi.useFakeTimers()
    try {
      render(<Area />)
      fireEvent.pointerDown(card(), { pointerType: 'touch' })
      fireEvent.pointerUp(card(), { pointerType: 'touch' })
      act(() => {
        vi.advanceTimersByTime(900)
      })
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
