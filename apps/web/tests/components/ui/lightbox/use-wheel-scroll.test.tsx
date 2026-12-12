import { render } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useWheelScroll } from '@/components/ui/lightbox/use-wheel-scroll'

function Strip({ overflow = true }: { overflow?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useWheelScroll(ref)
  return (
    <div
      data-testid="tira"
      ref={(el) => {
        ref.current = el
        if (!el) return
        Object.defineProperty(el, 'scrollWidth', {
          value: overflow ? 2000 : 300,
          configurable: true,
        })
        Object.defineProperty(el, 'clientWidth', { value: 300, configurable: true })
      }}
    />
  )
}

const wheel = (el: HTMLElement, init: WheelEventInit) => {
  const e = new WheelEvent('wheel', { cancelable: true, bubbles: true, ...init })
  el.dispatchEvent(e)
  return e
}

describe('rueda del mouse sobre la tira de miniaturas', () => {
  it('el giro vertical la desplaza de lado y no mueve la página', () => {
    const { getByTestId } = render(<Strip />)
    const el = getByTestId('tira')
    el.scrollBy = vi.fn()
    const e = wheel(el, { deltaY: 120 })
    expect(el.scrollBy).toHaveBeenCalledWith({ left: 120, behavior: 'auto' })
    expect(e.defaultPrevented).toBe(true)
  })

  it('en líneas (Firefox) convierte a píxeles', () => {
    const { getByTestId } = render(<Strip />)
    const el = getByTestId('tira')
    el.scrollBy = vi.fn()
    wheel(el, { deltaY: 3, deltaMode: 1 })
    expect(el.scrollBy).toHaveBeenCalledWith({ left: 120, behavior: 'auto' })
  })

  it('no hace nada si cabe entera o si el gesto ya es horizontal (trackpad)', () => {
    const { getByTestId, unmount } = render(<Strip overflow={false} />)
    const corta = getByTestId('tira')
    corta.scrollBy = vi.fn()
    expect(wheel(corta, { deltaY: 120 }).defaultPrevented).toBe(false)
    expect(corta.scrollBy).not.toHaveBeenCalled()
    unmount()
    const { getByTestId: get2 } = render(<Strip />)
    const larga = get2('tira')
    larga.scrollBy = vi.fn()
    expect(wheel(larga, { deltaX: 80, deltaY: 10 }).defaultPrevented).toBe(false)
    expect(larga.scrollBy).not.toHaveBeenCalled()
  })
})

describe('bordes de la tira (hay más fotos)', () => {
  it('desvanece solo el lado que esconde miniaturas', async () => {
    const { edgeMask } = await import('@/components/ui/lightbox/use-strip-edges')
    expect(edgeMask({ start: false, end: false })).toEqual({})
    expect(String(edgeMask({ start: false, end: true }).maskImage)).toMatch(
      /black 0, .*transparent 100%/,
    )
    expect(String(edgeMask({ start: true, end: false }).maskImage)).toMatch(
      /^linear-gradient\(to right, transparent 0/,
    )
  })
})

describe('barra propia de la tira', () => {
  it('solo aparece si hay más miniaturas y su indicador refleja lo visible', async () => {
    const { StripBar } = await import('@/components/ui/lightbox/strip-bar')
    const ref = { current: null }
    const { container, rerender } = render(
      <StripBar stripRef={ref} view={{ start: false, end: false, size: 1, offset: 0 }} />,
    )
    expect(container.querySelector('[data-testid="barra-miniaturas"]')).toBeNull()
    rerender(<StripBar stripRef={ref} view={{ start: true, end: true, size: 0.25, offset: 0.5 }} />)
    const thumb = container.querySelector('[data-testid="barra-miniaturas"] div div') as HTMLElement
    expect(thumb.style.left).toBe('50%')
    expect(thumb.style.width).toBe('25%')
  })
})
