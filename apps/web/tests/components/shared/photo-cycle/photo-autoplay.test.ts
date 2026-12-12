import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  autoplayAllowed,
  PHOTO_AUTOPLAY,
  registerAutoplay,
} from '@/components/shared/photo-cycle/photo-autoplay'

/** IntersectionObserver de prueba: las pruebas dictan cuánto se ve cada tarjeta. */
let notify: (list: Partial<IntersectionObserverEntry>[]) => void = () => {}
class FakeObserver {
  constructor(cb: (list: IntersectionObserverEntry[]) => void) {
    notify = (list) => cb(list as IntersectionObserverEntry[])
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

function card(top: number) {
  const el = document.createElement('article')
  el.getBoundingClientRect = () => ({ top, height: 300 }) as DOMRect
  const calls: string[] = []
  const entry = {
    el,
    start: vi.fn(() => {
      calls.push('start')
      return true
    }),
    stop: vi.fn(() => calls.push('stop')),
    hidden: vi.fn(() => calls.push('hidden')),
  }
  return { el, entry, calls }
}

const seen = (el: Element, ratio: number) => ({
  target: el,
  isIntersecting: ratio > 0,
  intersectionRatio: ratio,
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
})
afterEach(() => vi.useRealTimers())

describe('reproducción automática en táctil', () => {
  it('tras la quietud empieza SOLO la tarjeta más centrada con ≥ 60 % visible', () => {
    const a = card(-100) // centro en 50
    const b = card(250) // centro en 400 = centro de la pantalla
    const c = card(600)
    const offs = [a, b, c].map((x) => registerAutoplay(x.entry))
    notify([seen(a.el, 0.7), seen(b.el, 1), seen(c.el, 0.4)])
    vi.advanceTimersByTime(PHOTO_AUTOPLAY.idleMs - 1)
    expect(b.entry.start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(b.entry.start).toHaveBeenCalledTimes(1)
    expect(a.entry.start).not.toHaveBeenCalled()
    expect(c.entry.start).not.toHaveBeenCalled()

    // Hacer scroll (en cualquier contenedor) la devuelve a la portada; al parar se elige de nuevo.
    document.body.dispatchEvent(new Event('scroll'))
    expect(b.entry.stop).toHaveBeenCalledTimes(1)
    notify([seen(b.el, 0.3), seen(c.el, 1)])
    c.el.getBoundingClientRect = () => ({ top: 260, height: 300 }) as DOMRect
    vi.advanceTimersByTime(PHOTO_AUTOPLAY.idleMs)
    expect(c.entry.start).toHaveBeenCalledTimes(1)
    expect(b.entry.start).toHaveBeenCalledTimes(1)

    // Sale de pantalla: se detiene y queda sin animación.
    notify([seen(c.el, 0)])
    expect(c.entry.stop).toHaveBeenCalledTimes(1)
    for (const off of offs) off()
  })

  it('si la elegida no puede (la están deslizando), pasa a la siguiente', () => {
    const a = card(250)
    const b = card(300)
    a.entry.start.mockReturnValue(false)
    const offs = [registerAutoplay(a.entry), registerAutoplay(b.entry)]
    notify([seen(a.el, 1), seen(b.el, 0.9)])
    vi.advanceTimersByTime(PHOTO_AUTOPLAY.idleMs)
    expect(b.entry.start).toHaveBeenCalledTimes(1)
    for (const off of offs) off()
  })

  it('solo en táctil, sin ahorro de datos ni movimiento reducido', () => {
    const media = (hoverNone: boolean, reduced: boolean) =>
      vi.fn((q: string) => ({
        matches: q.includes('hover: none') ? hoverNone : q.includes('reduce') ? reduced : false,
      }))
    vi.stubGlobal('matchMedia', media(true, false))
    expect(autoplayAllowed()).toBe(true)
    vi.stubGlobal('matchMedia', media(false, false))
    expect(autoplayAllowed()).toBe(false)
    vi.stubGlobal('matchMedia', media(true, true))
    expect(autoplayAllowed()).toBe(false)
    vi.stubGlobal('matchMedia', media(true, false))
    Object.defineProperty(navigator, 'connection', {
      value: { saveData: true },
      configurable: true,
    })
    expect(autoplayAllowed()).toBe(false)
    Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true })
  })
})
