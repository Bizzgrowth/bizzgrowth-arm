import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useNearViewport } from '../../../src/features/public-catalog/use-near-viewport'

function Probe() {
  const [ref, near] = useNearViewport<HTMLDivElement>()
  return <div ref={ref}>{near ? 'cerca' : 'lejos'}</div>
}

describe('useNearViewport (mapa de la ficha diferido)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('espera a que el elemento se acerque a la pantalla', () => {
    let notify: ((entries: { isIntersecting: boolean }[]) => void) | undefined
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    render(<Probe />)
    expect(screen.getByText('lejos').textContent).toBe('lejos')
    act(() => notify?.([{ isIntersecting: true }]))
    expect(screen.getByText('cerca').textContent).toBe('cerca')
  })

  it('sin IntersectionObserver se considera visible', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    render(<Probe />)
    expect(screen.getByText('cerca').textContent).toBe('cerca')
  })
})
