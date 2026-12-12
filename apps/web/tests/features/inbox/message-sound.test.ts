import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUIET_MS, useMessageSound } from '../../../src/features/inbox/use-message-sound'

/*
 * Sonido de mensajes nuevos. Solo el tono del CRM (sin la ventana del navegador,
 * que sonaba doble), encendido por defecto, con antispam (una ráfaga = un tono) y desbloqueo del
 * audio con el primer clic (sin un gesto el navegador lo deja «suspendido» y no suena).
 */

const resume = vi.fn(async () => {})
const tones = vi.fn()
let lastCtx: FakeAudioContext | null = null

class FakeAudioContext extends EventTarget {
  state = 'suspended'
  currentTime = 0
  destination = {}
  constructor() {
    super()
    lastCtx = this
  }
  resume = vi.fn(async () => {
    resume()
    this.state = 'running'
    this.dispatchEvent(new Event('statechange'))
  })
  createOscillator() {
    tones()
    return {
      type: '',
      frequency: { value: 0 },
      connect: () => ({ connect: () => {} }),
      start: vi.fn(),
      stop: vi.fn(),
    }
  }
  createGain() {
    return {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: () => ({ connect: () => {} }),
    }
  }
}

/** Cada tono son dos notas (dos osciladores). */
const played = () => tones.mock.calls.length / 2

beforeEach(() => {
  resume.mockClear()
  tones.mockClear()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-29T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('sonido de mensajes nuevos', () => {
  it('bloqueado por el navegador hasta el primer clic: `locked` lo avisa y se apaga al desbloquear', () => {
    const { result } = renderHook(() => useMessageSound('u3'))
    if (lastCtx) {
      lastCtx.state = 'suspended'
      act(() => {
        lastCtx?.dispatchEvent(new Event('statechange'))
      })
    }
    expect(result.current.locked).toBe(true)
    act(() => {
      window.dispatchEvent(new Event('keydown'))
    })
    expect(result.current.locked).toBe(false)
  })

  it('encendido por defecto; el primer clic en la página desbloquea el audio', () => {
    const { result } = renderHook(() => useMessageSound('u1'))
    expect(result.current.enabled).toBe(true)
    act(() => {
      window.dispatchEvent(new Event('pointerdown'))
    })
    expect(resume).toHaveBeenCalled()
  })

  it('una ráfaga de mensajes suena UNA vez; pasado el silencio vuelve a sonar', () => {
    const { result } = renderHook(() => useMessageSound('u1'))
    act(() => {
      for (let i = 0; i < 10; i++) result.current.notify()
    })
    expect(played()).toBe(1)
    act(() => {
      vi.advanceTimersByTime(QUIET_MS - 500)
      result.current.notify()
    })
    expect(played()).toBe(1)
    act(() => {
      vi.advanceTimersByTime(600)
      result.current.notify()
    })
    expect(played()).toBe(2)
  })

  it('apagado no suena y la elección se recuerda por usuario', () => {
    const { result, rerender } = renderHook(() => useMessageSound('u1'))
    act(() => result.current.toggle())
    expect(result.current.enabled).toBe(false)
    tones.mockClear()
    act(() => result.current.notify())
    expect(played()).toBe(0)
    rerender()
    expect(renderHook(() => useMessageSound('u1')).result.current.enabled).toBe(false)
    expect(renderHook(() => useMessageSound('u2')).result.current.enabled).toBe(true)
  })
})
