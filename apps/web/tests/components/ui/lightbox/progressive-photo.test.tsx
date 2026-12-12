import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PresenceContext } from 'motion/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProgressivePhoto } from '../../../../src/components/ui/lightbox/progressive-photo'

const base = '/media/t/p/f'
const variants = [320, 640, 960].map((w) => ({
  url: `${base}/image-${w}.webp`,
  width: w,
  height: w,
}))
const SRC = `${base}/image-960.webp`

function photo(onReady = vi.fn(), deferMs = 0) {
  return render(
    <ProgressivePhoto
      src={SRC}
      variants={variants}
      width={500}
      height={500}
      alt="Casa — foto 1 de 3"
      onReady={onReady}
      deferMs={deferMs}
    />,
  )
}
const sharp = () => screen.getByRole('img', { name: /foto 1 de 3/ }) as HTMLImageElement
const preview = () => document.querySelector<HTMLImageElement>('[data-lightbox-preview]')

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('foto progresiva del visor', () => {
  it('pinta la vista previa difuminada al instante y la nítida va con prioridad alta', () => {
    photo()
    expect(preview()?.getAttribute('src')).toBe(`${base}/image-320.webp`)
    expect(preview()?.className).toContain('blur')
    expect(preview()?.getAttribute('aria-hidden')).toBe('true')
    expect(sharp().getAttribute('fetchpriority')).toBe('high')
    expect(sharp().getAttribute('sizes')).toBe('500px')
    expect(sharp().getAttribute('srcset')).toContain('image-960.webp 960w')
    expect(sharp().dataset.phase).toBe('loading')
  })

  it('si la nítida tarda, entra con fundido y después se quita la vista previa', async () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const onReady = vi.fn()
    photo(onReady)
    now = 1500
    fireEvent.load(sharp())
    await waitFor(() => expect(sharp().dataset.phase).toBe('fading'))
    expect(sharp().className).toContain('transition-opacity')
    expect(onReady).toHaveBeenCalledWith(SRC)
    await waitFor(() => expect(sharp().dataset.phase).toBe('done'))
    expect(preview()).toBeNull()
  })

  it('si llega enseguida (caché), sin fundido', async () => {
    photo()
    fireEvent.load(sharp())
    await waitFor(() => expect(sharp().dataset.phase).toBe('done'))
    expect(preview()).toBeNull()
  })

  it('un error también libera la cola (y deja la vista previa)', async () => {
    const onReady = vi.fn()
    photo(onReady)
    fireEvent.error(sharp())
    await waitFor(() => expect(onReady).toHaveBeenCalledWith(SRC))
    expect(preview()).not.toBeNull()
  })

  it('al desmontar suelta la descarga (sin src ni srcset)', () => {
    const { unmount } = photo()
    const img = sharp()
    expect(img.getAttribute('src')).toBe(SRC)
    unmount()
    expect(img.getAttribute('src')).toBeNull()
    expect(img.getAttribute('srcset')).toBeNull()
  })

  it('con espera (paso rápido): no pide la nítida hasta que pasa; si se abandona antes, nunca', async () => {
    const { unmount } = photo(vi.fn(), 200)
    const img = sharp()
    expect(img.getAttribute('src')).toBeNull()
    expect(preview()).not.toBeNull()
    await waitFor(() => expect(img.getAttribute('src')).toBe(SRC))
    unmount()
    const second = photo(vi.fn(), 200)
    const other = sharp()
    await new Promise((r) => setTimeout(r, 50))
    second.unmount()
    await new Promise((r) => setTimeout(r, 250))
    expect(other.getAttribute('src')).toBeNull()
  })

  it('si sale (animación de salida) antes de pedir la nítida, ya no la pide', async () => {
    const tree = (isPresent: boolean) => (
      <PresenceContext.Provider value={{ id: 'f', isPresent, register: () => () => {} }}>
        <ProgressivePhoto
          src={SRC}
          variants={variants}
          width={500}
          height={500}
          alt="Casa — foto 1 de 3"
          onReady={vi.fn()}
          deferMs={200}
        />
      </PresenceContext.Provider>
    )
    const { rerender } = render(tree(true))
    const img = sharp()
    rerender(tree(false))
    await new Promise((r) => setTimeout(r, 350))
    // Sigue en pantalla (saliendo), pero sin descarga.
    expect(img.isConnected).toBe(true)
    expect(img.getAttribute('src')).toBeNull()
  })

  it('una nítida que ya llegó se queda durante la salida', () => {
    const tree = (isPresent: boolean) => (
      <PresenceContext.Provider value={{ id: 'f', isPresent, register: () => () => {} }}>
        <ProgressivePhoto
          src={SRC}
          variants={variants}
          width={500}
          height={500}
          alt="Casa — foto 1 de 3"
          onReady={vi.fn()}
        />
      </PresenceContext.Provider>
    )
    const { rerender } = render(tree(true))
    fireEvent.load(sharp())
    rerender(tree(false))
    expect(sharp().getAttribute('src')).toBe(SRC)
  })
})
