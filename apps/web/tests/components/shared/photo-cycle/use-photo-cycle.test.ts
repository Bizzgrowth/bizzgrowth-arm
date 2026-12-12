import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  nextIndex,
  PHOTO_CYCLE_TIMING as T,
  usePhotoCycle,
} from '@/components/shared/photo-cycle/use-photo-cycle'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const setup = (count = 4, reducedMotion = false) =>
  renderHook(() => usePhotoCycle({ count, reducedMotion }))

type Hook = ReturnType<typeof setup>
// Cada paso programa el siguiente temporizador al volver a pintar: un `advance` por paso.
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const ready = (h: Hook, ...idx: number[]) =>
  act(() => {
    for (const i of idx) h.result.current.markReady(i)
  })

describe('usePhotoCycle', () => {
  it('espera ~600 ms antes de empezar y precarga solo la siguiente', () => {
    const h = setup()
    act(() => h.result.current.start())
    expect(h.result.current.state.phase).toBe('intent')
    // Cruzar la tarjeta no descarga nada; tras 150 ms se monta la 2.ª (lista al terminar la espera).
    expect(h.result.current.state.mounted).toEqual([])
    advance(T.preload)
    expect(h.result.current.state.mounted).toEqual([1])
    ready(h, 1)
    advance(T.intent - T.preload - 1)
    expect(h.result.current.state.active).toBe(0)
    advance(1)
    expect(h.result.current.state.phase).toBe('playing')
    expect(h.result.current.state.active).toBe(1)
    // Mientras se ve la 2.ª, se monta la 3.ª (una por delante).
    expect(h.result.current.state.mounted).toEqual([1, 2])
  })

  it('avanza cada ~1,8 s con fundido desde la anterior y vuelve a empezar', () => {
    const h = setup(3)
    act(() => h.result.current.start())
    ready(h, 1, 2)
    advance(T.intent)
    expect(h.result.current.state.active).toBe(1)
    advance(T.interval)
    expect(h.result.current.state.active).toBe(2)
    expect(h.result.current.state.previous).toBe(1)
    advance(T.interval)
    // Máximo de fotos: vuelve a la portada y sigue.
    expect(h.result.current.state.active).toBe(0)
    advance(T.interval)
    expect(h.result.current.state.active).toBe(1)
  })

  it('no avanza a una foto sin decodificar; avanza en cuanto está lista', () => {
    const h = setup()
    act(() => h.result.current.start())
    advance(T.intent + T.interval * 3)
    expect(h.result.current.state.active).toBe(0)
    expect(h.result.current.state.waiting).toBe(true)
    ready(h, 1)
    expect(h.result.current.state.active).toBe(1)
    expect(h.result.current.state.waiting).toBe(false)
    // La 3.ª aún no está: se queda en la 2.ª.
    advance(T.interval * 2)
    expect(h.result.current.state.active).toBe(1)
  })

  it('una foto que no carga se salta', () => {
    const h = setup(4)
    act(() => h.result.current.start())
    ready(h, 1)
    advance(T.intent)
    act(() => h.result.current.markFailed(2))
    expect(h.result.current.state.mounted).not.toContain(2)
    ready(h, 3)
    advance(T.interval)
    expect(h.result.current.state.active).toBe(3)
    expect(nextIndex(1, 4, [2])).toBe(3)
  })

  it('al salir vuelve a la portada con fundido rápido y desmonta las capas', () => {
    const h = setup()
    act(() => h.result.current.start())
    ready(h, 1, 2)
    advance(T.intent)
    advance(T.interval)
    expect(h.result.current.state.active).toBe(2)
    act(() => h.result.current.stop())
    expect(h.result.current.state).toMatchObject({ phase: 'idle', active: 0, previous: 2 })
    expect(h.result.current.state.leaving).toBe(true)
    advance(T.leave + 100)
    expect(h.result.current.state.mounted).toEqual([])
    expect(h.result.current.state.leaving).toBe(false)
    // Ningún temporizador sigue corriendo.
    advance(T.interval * 4)
    expect(h.result.current.state.active).toBe(0)
  })

  it('al volver a entrar empieza otra vez desde la 2.ª foto', () => {
    const h = setup()
    act(() => h.result.current.start())
    ready(h, 1, 2, 3)
    advance(T.intent)
    advance(T.interval)
    advance(T.interval)
    expect(h.result.current.state.active).toBe(3)
    act(() => h.result.current.stop())
    act(() => h.result.current.start())
    expect(h.result.current.state.active).toBe(0)
    advance(T.intent)
    expect(h.result.current.state.active).toBe(1)
  })

  it('cruzar la tarjeta (salir antes de 600 ms) no cambia nada', () => {
    const h = setup()
    act(() => h.result.current.start())
    ready(h, 1)
    advance(T.intent / 2)
    act(() => h.result.current.stop())
    advance(T.intent * 3)
    expect(h.result.current.state.active).toBe(0)
  })

  it('una sola foto: nada cambia', () => {
    const h = setup(1)
    act(() => h.result.current.start())
    advance(T.intent + T.interval * 3)
    expect(h.result.current.state).toMatchObject({ phase: 'idle', active: 0, mounted: [] })
  })

  it('movimiento reducido: no pasan solas, pero sí el cambio manual', () => {
    const h = setup(4, true)
    act(() => h.result.current.start())
    advance(T.intent + T.interval * 3)
    expect(h.result.current.state.phase).toBe('idle')
    act(() => h.result.current.goTo(1))
    expect(h.result.current.state).toMatchObject({ phase: 'manual', active: 1, previous: 0 })
    // En manual se precarga solo la siguiente.
    expect(h.result.current.state.mounted).toEqual([1, 2])
    advance(T.interval * 3)
    expect(h.result.current.state.active).toBe(1)
  })

  it('deslizar detiene la reproducción automática en la foto actual', () => {
    const h = setup()
    act(() => h.result.current.start())
    ready(h, 1, 2)
    advance(T.intent)
    act(() => h.result.current.hold())
    expect(h.result.current.state).toMatchObject({ phase: 'manual', active: 1 })
    advance(T.interval * 3)
    expect(h.result.current.state.active).toBe(1)
    act(() => h.result.current.goTo(9))
    expect(h.result.current.state.active).toBe(1)
    act(() => h.result.current.reset())
    expect(h.result.current.state).toMatchObject({ phase: 'idle', active: 0, mounted: [] })
  })

  it('limpia el temporizador al desmontar', () => {
    const h = setup()
    act(() => h.result.current.start())
    h.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
