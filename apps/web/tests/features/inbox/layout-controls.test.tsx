import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChipScroller } from '../../../src/features/inbox/components/chip-scroller'
import { PaneSplitter } from '../../../src/features/inbox/components/pane-splitter'
import {
  LIST_LIMITS,
  readPaneWidths,
  usePaneWidths,
  writePaneWidths,
} from '../../../src/features/inbox/use-pane-widths'

/*
 * Diseño de la bandeja como WhatsApp Web: el divisor redimensionable (arrastre, teclado,
 * doble clic, límites y ancho recordado por usuario) y la fila de cápsulas (la rueda vertical la
 * desplaza en horizontal y los bordes avisan que hay más).
 */

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

function Harness({ userId = 'u1' }: { userId?: string }) {
  const panes = usePaneWidths(userId)
  return (
    <PaneSplitter
      label="Ancho de la lista"
      value={panes.widths.list}
      limits={LIST_LIMITS}
      side="before"
      onChange={(w) => panes.set('list', w)}
      onCommit={(w) => panes.commit('list', w)}
    />
  )
}

const sep = () => screen.getByRole('separator', { name: 'Ancho de la lista' })
const now = () => Number(sep().getAttribute('aria-valuenow'))

describe('PaneSplitter', () => {
  it('es accesible: separador vertical con valor, mínimo y máximo', () => {
    render(<Harness />)
    expect(sep().getAttribute('aria-orientation')).toBe('vertical')
    expect(now()).toBe(LIST_LIMITS.initial)
    expect(sep().getAttribute('aria-valuemin')).toBe(String(LIST_LIMITS.min))
    expect(sep().getAttribute('aria-valuemax')).toBe(String(LIST_LIMITS.max))
    expect(sep().tabIndex).toBe(0)
  })

  it('teclado: flechas de 16 px (Mayús 64), Inicio/Fin y Enter restablece', () => {
    render(<Harness />)
    fireEvent.keyDown(sep(), { key: 'ArrowRight' })
    expect(now()).toBe(LIST_LIMITS.initial + 16)
    fireEvent.keyDown(sep(), { key: 'ArrowLeft', shiftKey: true })
    expect(now()).toBe(LIST_LIMITS.initial + 16 - 64)
    fireEvent.keyDown(sep(), { key: 'End' })
    expect(now()).toBe(LIST_LIMITS.max)
    fireEvent.keyDown(sep(), { key: 'Home' })
    expect(now()).toBe(LIST_LIMITS.min)
    fireEvent.keyDown(sep(), { key: 'Enter' })
    expect(now()).toBe(LIST_LIMITS.initial)
  })

  it('arrastre con el puntero, sin pasar los límites; doble clic restablece', () => {
    vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(() => {})
    vi.spyOn(HTMLElement.prototype, 'hasPointerCapture').mockReturnValue(false)
    render(<Harness />)
    fireEvent.pointerDown(sep(), { button: 0, clientX: 100, pointerId: 1 })
    fireEvent.pointerMove(sep(), { clientX: 140, pointerId: 1 })
    expect(now()).toBe(LIST_LIMITS.initial + 40)
    fireEvent.pointerMove(sep(), { clientX: 5000, pointerId: 1 })
    expect(now()).toBe(LIST_LIMITS.max)
    fireEvent.pointerUp(sep(), { pointerId: 1 })
    expect(readPaneWidths('u1').list).toBe(LIST_LIMITS.max)
    fireEvent.doubleClick(sep())
    expect(now()).toBe(LIST_LIMITS.initial)
  })

  it('recuerda el ancho POR USUARIO y tolera un almacenamiento roto', () => {
    writePaneWidths('u1', { list: 420, panel: 360 })
    const { unmount } = render(<Harness userId="u1" />)
    expect(now()).toBe(420)
    unmount()
    render(<Harness userId="u2" />)
    expect(now()).toBe(LIST_LIMITS.initial)
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado')
    })
    expect(readPaneWidths('u1')).toEqual({ list: LIST_LIMITS.initial, panel: 360 })
  })
})

function Chips() {
  const [n] = useState(8)
  return (
    <ChipScroller label="Filtrar conversaciones">
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lista fija de la prueba
        <button key={i} type="button">
          Cápsula {i}
        </button>
      ))}
    </ChipScroller>
  )
}

describe('ChipScroller', () => {
  it('la rueda vertical desplaza en horizontal y marca los bordes con más cápsulas', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    render(<Chips />)
    const group = screen.getByRole('group', { name: 'Filtrar conversaciones' })
    expect(group.dataset.overflowRight).toBe('true')
    expect(group.dataset.overflowLeft).toBeUndefined()
    const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true })
    act(() => {
      group.dispatchEvent(wheel)
    })
    expect(wheel.defaultPrevented).toBe(true)
    expect(group.scrollLeft).toBe(120)
    act(() => {
      group.dispatchEvent(new Event('scroll'))
    })
    expect(group.dataset.overflowLeft).toBe('true')
  })

  it('sin desborde la rueda no se intercepta (la página sigue con su scroll)', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    render(<Chips />)
    const group = screen.getByRole('group', { name: 'Filtrar conversaciones' })
    const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true })
    group.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(false)
    expect(group.style.maskImage).toBe('')
  })

  it('con Tab la cápsula enfocada se trae a la vista', () => {
    const into = vi.fn()
    HTMLElement.prototype.scrollIntoView = into
    render(<Chips />)
    fireEvent.focus(screen.getByRole('button', { name: 'Cápsula 7' }))
    expect(into).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })
})
