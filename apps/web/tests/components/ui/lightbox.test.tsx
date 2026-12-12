import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Lightbox } from '../../../src/components/ui/lightbox'
import type { ImageVariant } from '../../../src/lib/responsive-image'

const IMAGES = ['/a.webp', '/b.webp', '/c.webp']

function Harness({
  onClose,
  images = IMAGES,
  variants,
}: {
  onClose?: () => void
  images?: string[]
  variants?: Record<string, ImageVariant[]>
}) {
  const [open, setOpen] = useState(true)
  const [index, setIndex] = useState(0)
  return (
    <Lightbox
      images={images}
      variants={variants}
      title="Casa en Laureles"
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) onClose?.()
      }}
      index={index}
      onIndexChange={setIndex}
      getOriginRect={() => null}
    />
  )
}

const counter = () => screen.getByText(/\d \/ 3/).textContent
/** Simula que llegó la versión nítida de la foto `n` (1-based). */
const loadSharp = (n: number) =>
  fireEvent.load(screen.getByRole('img', { name: new RegExp(`foto ${n} de`) }))
const stripImages = () =>
  Array.from(
    screen.getByRole('tablist', { name: 'Miniaturas' }).querySelectorAll<HTMLImageElement>('img'),
  )
/** Versiones por ancho de prueba de una foto `/x.webp` → `/x-320.webp`… */
const variantsOf = (src: string) =>
  [320, 640, 960, 1280].map((w) => ({
    url: src.replace('.webp', `-${w}.webp`),
    width: w,
    height: w,
  }))

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'connection')
})

describe('Visor de fotos', () => {
  it('muestra contador y miniaturas; flechas del teclado navegan (con vuelta)', async () => {
    render(<Harness />)
    expect(counter()).toBe('1 / 3')
    expect(screen.getAllByRole('tab')).toHaveLength(3)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(counter()).toBe('2 / 3')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(counter()).toBe('3 / 3')
    fireEvent.keyDown(window, { key: 'Home' })
    expect(counter()).toBe('1 / 3')
    fireEvent.keyDown(window, { key: 'End' })
    expect(counter()).toBe('3 / 3')
  })

  it('los botones y las miniaturas cambian de foto', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: 'Foto siguiente' }))
    expect(counter()).toBe('2 / 3')
    await userEvent.click(screen.getByRole('button', { name: 'Foto anterior' }))
    expect(counter()).toBe('1 / 3')
    const strip = screen.getByRole('tablist', { name: 'Miniaturas' })
    await userEvent.click(within(strip).getByRole('tab', { name: 'Foto 3' }))
    expect(counter()).toBe('3 / 3')
    expect(within(strip).getByRole('tab', { name: 'Foto 3' }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })

  it('precarga la siguiente y después la anterior, solo cuando llegó la actual y con prioridad baja', async () => {
    const created: { img: HTMLImageElement; src: string; priority: string }[] = []
    const RealImage = window.Image
    vi.stubGlobal(
      'Image',
      class extends RealImage {
        override set src(v: string) {
          created.push({ img: this, src: v, priority: this.fetchPriority })
        }
      },
    )
    render(<Harness />)
    expect(created).toEqual([])
    loadSharp(1)
    await waitFor(() => expect(created.map((c) => c.src)).toEqual(['/b.webp']))
    expect(created[0]?.priority).toBe('low')
    // De a una: la anterior entra cuando termina la siguiente.
    created[0]?.img.onload?.(new Event('load'))
    await waitFor(() => expect(created.map((c) => c.src)).toEqual(['/b.webp', '/c.webp']))
  })

  it('al pasar fotos rápido, la nítida de cada foto se pide con espera (las de paso no se piden)', async () => {
    render(<Harness />)
    loadSharp(1)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    const third = screen.getByRole('img', { name: /foto 3 de 3/ })
    expect(third.getAttribute('src')).toBeNull()
    await waitFor(() => expect(third.getAttribute('src')).toBe('/c.webp'))
  })

  it('una foto que se deja antes de pedir su nítida (sale con su animación) ya no la pide', async () => {
    render(<Harness />)
    loadSharp(1)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    const third = screen.getByRole('img', { name: /foto 3 de 3/ })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(counter()).toBe('1 / 3')
    await new Promise((r) => setTimeout(r, 400))
    expect(third.getAttribute('src')).toBeNull()
  })

  it('la tira espera a la foto actual y después pide de a 3, versión liviana y prioridad baja', async () => {
    const images = Array.from({ length: 8 }, (_, i) => `/f${i}.webp`)
    const variants = Object.fromEntries(images.map((s) => [s, variantsOf(s)]))
    render(<Harness images={images} variants={variants} />)
    expect(stripImages()).toHaveLength(0)
    loadSharp(1)
    await waitFor(() => expect(stripImages()).toHaveLength(3))
    expect(stripImages().map((i) => i.getAttribute('src'))).toEqual([
      '/f0-320.webp',
      '/f1-320.webp',
      '/f2-320.webp',
    ])
    expect(stripImages().every((i) => i.getAttribute('fetchpriority') === 'low')).toBe(true)
    fireEvent.load(stripImages()[0] as HTMLImageElement)
    await waitFor(() => expect(stripImages()).toHaveLength(4))
  })

  it('la foto nítida va primero y, mientras llega, se ve la versión liviana difuminada', () => {
    const variants = Object.fromEntries(IMAGES.map((s) => [s, variantsOf(s)]))
    render(<Harness variants={variants} />)
    const sharp = screen.getByRole('img', { name: /foto 1 de 3/ })
    expect(sharp.getAttribute('fetchpriority')).toBe('high')
    expect(sharp.getAttribute('srcset')).toContain('/a-1280.webp 1280w')
    const preview = document.querySelector('[data-lightbox-preview]')
    expect(preview?.getAttribute('src')).toBe('/a-320.webp')
  })

  it('en 3G la foto nítida no pasa de 960 px', () => {
    Object.defineProperty(navigator, 'connection', {
      value: { effectiveType: '3g' },
      configurable: true,
    })
    const variants = Object.fromEntries(IMAGES.map((s) => [s, variantsOf(s)]))
    render(<Harness variants={variants} />)
    const sharp = screen.getByRole('img', { name: /foto 1 de 3/ })
    expect(sharp.getAttribute('src')).toBe('/a-960.webp')
    expect(sharp.getAttribute('srcset')).not.toContain('1280w')
  })

  it('cierra con Escape', async () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('cierra con clic en el fondo (fuera de la foto) y con ×', async () => {
    const onClose = vi.fn()
    const { unmount } = render(<Harness onClose={onClose} />)
    const stage = document.querySelector('[data-lightbox-stage]') as HTMLElement
    fireEvent.click(stage)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    unmount()
    render(<Harness onClose={onClose} />)
    // Clic sobre la foto NO cierra.
    fireEvent.click(screen.getByRole('img', { name: /foto 1 de 3/ }))
    await new Promise((r) => setTimeout(r, 250))
    expect(onClose).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar visor' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2))
  })
})
