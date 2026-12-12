import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CardPhotoCycler } from '@/components/shared/photo-cycle/card-photo-cycler'
import { PHOTO_SWIPE } from '@/components/shared/photo-cycle/photo-swipe'
import { PHOTO_CYCLE_TIMING as T } from '@/components/shared/photo-cycle/use-photo-cycle'

const photos = [2, 3, 4].map((n) => ({
  url: `/media/t/p/${n}-640.webp`,
  variants: [
    { url: `/media/t/p/${n}-320.webp`, width: 320, height: 240 },
    { url: `/media/t/p/${n}-640.webp`, width: 640, height: 480 },
  ],
}))

beforeEach(() => {
  vi.useFakeTimers()
  // happy-dom no decodifica: `decode()` resuelve al instante.
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined)
})
afterEach(() => vi.useRealTimers())

function renderCard(swipe = false, extra = photos) {
  const view = render(
    <article data-photo-card="" style={swipe ? { touchAction: 'pan-y' } : undefined}>
      <a href="/ficha">Ficha</a>
      <div style={{ position: 'relative' }}>
        <img src="/media/t/p/1.webp" alt="" />
        <CardPhotoCycler
          cover={{ src: '/media/t/p/1.webp' }}
          photos={extra}
          sizes="(min-width: 1024px) 360px, 88vw"
        />
      </div>
    </article>,
  )
  const card = view.container.querySelector('article') as HTMLElement
  const overlay = view.container.querySelector('[data-photo-cycler]') as HTMLElement
  return { ...view, card, overlay }
}

const layer = (overlay: HTMLElement, i: number) =>
  overlay.querySelector<HTMLElement>(`[data-layer="${i}"]`)

/** La capa monta su `<img>`: simula la carga y la decodificación. */
async function load(overlay: HTMLElement, i: number) {
  const img = layer(overlay, i)?.querySelector('img')
  if (!img) throw new Error(`sin capa ${i}`)
  fireEvent.load(img)
  await act(async () => {})
}

const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms))

describe('CardPhotoCycler', () => {
  it('sin interacción no monta nada (HTML liviano y sin descargas)', () => {
    const { overlay } = renderCard()
    expect(overlay.getAttribute('aria-hidden')).toBe('true')
    expect(overlay.querySelectorAll('img')).toHaveLength(0)
  })

  it('una sola foto: no pinta el ciclo', () => {
    const { container } = renderCard(false, [])
    expect(container.querySelector('[data-photo-cycler]')).toBeNull()
  })

  it('ratón: espera, fundido a la 2.ª ya decodificada, rayitas y vuelta a la portada', async () => {
    const { card, overlay } = renderCard()
    fireEvent.pointerEnter(card, { pointerType: 'mouse' })
    // Cruzar la tarjeta no descarga nada: la 2.ª se monta tras una permanencia corta.
    expect(layer(overlay, 1)).toBeNull()
    tick(T.preload)
    const second = layer(overlay, 1)?.querySelector('img')
    // Precarga liviana: srcset de versiones chicas, decorativa y diferida.
    expect(second?.getAttribute('srcset')).toContain('2-320.webp 320w')
    expect(second?.getAttribute('alt')).toBe('')
    expect(second?.getAttribute('loading')).toBe('lazy')
    await load(overlay, 1)
    expect(layer(overlay, 1)?.style.opacity).toBe('0')
    tick(T.intent - T.preload)
    expect(overlay.dataset.active).toBe('1')
    expect(layer(overlay, 1)?.style.opacity).toBe('1')
    expect(layer(overlay, 1)?.style.transition).toContain(`${T.fade}ms`)
    expect(overlay.querySelectorAll('[data-bar]')).toHaveLength(4)
    // La 3.ª no está decodificada: no se avanza.
    tick(T.interval)
    expect(overlay.dataset.active).toBe('1')
    await load(overlay, 2)
    expect(overlay.dataset.active).toBe('2')
    fireEvent.pointerLeave(card, { pointerType: 'mouse' })
    expect(overlay.dataset.active).toBe('0')
    expect(layer(overlay, 2)?.style.opacity).toBe('0')
    expect(layer(overlay, 2)?.style.transition).toContain(`${T.leave}ms`)
    tick(T.leave + 100)
    expect(overlay.querySelectorAll('img')).toHaveLength(0)
  })

  it('el toque no se toma como ratón (sin hover en táctil)', () => {
    const { card, overlay } = renderCard()
    fireEvent.pointerEnter(card, { pointerType: 'touch' })
    tick(T.intent * 2)
    expect(overlay.querySelectorAll('img')).toHaveLength(0)
  })

  it('táctil: deslizar a la izquierda pasa a la 2.ª y anula el clic del enlace', async () => {
    const { card, overlay } = renderCard(true)
    overlay.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 225, width: 300, height: 225 }) as DOMRect
    const at = (type: string, x: number, y = 100, t = 0) =>
      fireEvent(
        card,
        new PointerEvent(type, {
          bubbles: true,
          pointerType: 'touch',
          isPrimary: true,
          pointerId: 1,
          clientX: x,
          clientY: y,
          timeStamp: t,
        } as PointerEventInit),
      )
    at('pointerdown', 250)
    // Tocar la foto precarga la siguiente.
    await load(overlay, 1)
    at('pointermove', 235, 101, 16)
    at('pointermove', 120, 102, 120)
    act(() => vi.advanceTimersByTime(20))
    at('pointerup', 120, 102, 130)
    tick(PHOTO_SWIPE.settleMs)
    expect(overlay.dataset.active).toBe('1')
    const link = card.querySelector('a') as HTMLAnchorElement
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
  })

  it('táctil vertical (scroll) no cambia la foto', async () => {
    const { card, overlay } = renderCard(true)
    overlay.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 300, bottom: 225, width: 300, height: 225 }) as DOMRect
    const at = (type: string, x: number, y: number) =>
      fireEvent(
        card,
        new PointerEvent(type, {
          bubbles: true,
          pointerType: 'touch',
          isPrimary: true,
          pointerId: 2,
          clientX: x,
          clientY: y,
        } as PointerEventInit),
      )
    at('pointerdown', 150, 100)
    await load(overlay, 1)
    at('pointermove', 145, 160)
    at('pointerup', 60, 200)
    tick(PHOTO_SWIPE.settleMs)
    expect(overlay.dataset.active).toBe('0')
  })
})
