import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTabBadge } from '../../../src/features/inbox/use-tab-badge'

/*
 * Aviso en la pestaña: «(N) » en el título con chats sin leer («99+» desde 100) y
 * vuelta al título normal sin pendientes o al salir de la Bandeja.
 */

afterEach(() => {
  document.title = ''
})

describe('aviso de chats sin leer en la pestaña', () => {
  it('pone, actualiza y quita el número del título', () => {
    document.title = 'Bandeja · Bizzgrowth ARM'
    const { rerender, unmount } = renderHook(({ n }) => useTabBadge(n), {
      initialProps: { n: 3 as number | undefined },
    })
    expect(document.title).toBe('(3) Bandeja · Bizzgrowth ARM')
    rerender({ n: 120 })
    expect(document.title).toBe('(99+) Bandeja · Bizzgrowth ARM')
    rerender({ n: 0 })
    expect(document.title).toBe('Bandeja · Bizzgrowth ARM')
    rerender({ n: 2 })
    unmount()
    expect(document.title).toBe('Bandeja · Bizzgrowth ARM')
  })

  it('sin datos todavía no toca el título', () => {
    document.title = 'Bandeja'
    renderHook(() => useTabBadge(undefined))
    expect(document.title).toBe('Bandeja')
  })
})

describe('ícono de la pestaña', () => {
  it('con pendientes pinta el aviso; en 0 el MISMO link vuelve al ícono original (Chrome lo repinta)', async () => {
    const ctx = {
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillText: vi.fn(),
    } as unknown as CanvasRenderingContext2D
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,AVISO',
    )
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        complete = true
        naturalWidth = 48
        set src(_v: string) {
          queueMicrotask(() => this.onload?.())
        }
      },
    )
    const { rerender } = renderHook(({ n }) => useTabBadge(n), { initialProps: { n: 2 } })
    const link = () => document.getElementById('inmo-tab-badge') as HTMLLinkElement | null
    await waitFor(() => expect(link()?.href).toContain('data:image/png'))
    rerender({ n: 0 })
    await waitFor(() => expect(link()?.href).toContain('/favicon.svg'))
    // Un dibujo viejo que termina tarde no vuelve a poner el círculo rojo.
    await new Promise((r) => setTimeout(r, 20))
    expect(link()?.href).toContain('/favicon.svg')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
})
