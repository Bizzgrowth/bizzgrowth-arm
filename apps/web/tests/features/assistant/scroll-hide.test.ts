import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { watchScrollDirection } from '../../../src/features/assistant/scroll-hide'

/** Contenedor desplazable con medidas fijas (jsdom no calcula diseño). */
function scroller(height = 800, content = 3000) {
  const el = document.createElement('main')
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true })
  Object.defineProperty(el, 'scrollHeight', { value: content, configurable: true })
  document.body.append(el)
  const scrollTo = (top: number) => {
    el.scrollTop = top
    el.dispatchEvent(new Event('scroll'))
  }
  return { el, scrollTo }
}

describe('burbuja del asistente: se aparta al bajar leyendo (móvil)', () => {
  let stop: () => void
  const root = document.documentElement
  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true })
    stop = watchScrollDirection(root)
  })
  afterEach(() => {
    stop()
    document.body.innerHTML = ''
  })

  it('bajar la oculta y subir la devuelve', () => {
    const { scrollTo } = scroller()
    scrollTo(200)
    expect(root.dataset.assistantScroll).toBe('down')
    scrollTo(150)
    expect(root.dataset.assistantScroll).toBeUndefined()
  })

  it('ignora el temblor y la zona de arriba; al final sigue oculta (no tapa el último botón)', () => {
    const { scrollTo } = scroller()
    scrollTo(0)
    scrollTo(60)
    expect(root.dataset.assistantScroll).toBeUndefined()
    scrollTo(300)
    expect(root.dataset.assistantScroll).toBe('down')
    scrollTo(305)
    expect(root.dataset.assistantScroll).toBe('down')
    scrollTo(2200)
    expect(root.dataset.assistantScroll).toBe('down')
  })

  it('las listas internas pequeñas no cuentan y al desmontar se limpia', () => {
    const { scrollTo } = scroller(200, 1000)
    scrollTo(0)
    scrollTo(400)
    expect(root.dataset.assistantScroll).toBeUndefined()
    const big = scroller()
    big.scrollTo(0)
    big.scrollTo(400)
    expect(root.dataset.assistantScroll).toBe('down')
    stop()
    expect(root.dataset.assistantScroll).toBeUndefined()
  })
})
