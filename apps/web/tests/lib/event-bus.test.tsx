import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEventBus } from '@/lib/event-bus'
import { FakeEventSource } from '../support/fake-event-source'

/*
 * Bus de eventos en vivo: UNA conexión SSE por pestaña compartida por todas las pantallas.
 * Producción: con la pestaña oculta la conexión se cerraba y al volver no se recuperaba
 * lo perdido; ahora toda REAPERTURA avisa con `onReconnect` y un suscriptor `background` (sonido y
 * aviso de la pestaña) la mantiene abierta en segundo plano.
 */

let visibility: DocumentVisibilityState = 'visible'
const live = () => FakeEventSource.live()

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const hide = () => {
  visibility = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
}
const show = () => {
  visibility = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('una sola conexión por pestaña', () => {
  it('varias pantallas suscritas comparten UNA conexión y cada una recibe solo sus eventos', () => {
    const leads = vi.fn()
    const inbox = vi.fn()
    const both = vi.fn()
    renderHook(() => useEventBus({ events: ['lead.updated'], onEvent: leads }))
    renderHook(() => useEventBus({ events: ['message.created'], onEvent: inbox }))
    renderHook(() => useEventBus({ events: ['lead.updated', 'message.created'], onEvent: both }))
    expect(FakeEventSource.instances).toHaveLength(1)
    const es = FakeEventSource.instances[0]
    expect(es?.url).toContain('/v1/events')
    expect(es?.init?.withCredentials).toBe(true)
    act(() => es?.open())
    act(() => es?.emit('message.created', { type: 'message.created', data: { id: 'm1' } }))
    expect(inbox).toHaveBeenCalledWith({
      event: 'message.created',
      data: { type: 'message.created', data: { id: 'm1' } },
      id: 'e1',
    })
    expect(leads).not.toHaveBeenCalled()
    expect(both).toHaveBeenCalledTimes(1)
    // El estado es el de la conexión compartida.
    const { result } = renderHook(() => useEventBus({ events: ['x'] }))
    expect(result.current.status).toBe('open')
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it('suscribirse a un tipo nuevo con la conexión abierta lo escucha sin reconectar', () => {
    renderHook(() => useEventBus({ events: ['lead.updated'] }))
    const es = FakeEventSource.instances[0]
    act(() => es?.open())
    const fn = vi.fn()
    renderHook(() => useEventBus({ events: ['escalation.created'], onEvent: fn }))
    act(() => es?.emit('escalation.created', { type: 'escalation.created' }))
    expect(fn).toHaveBeenCalledTimes(1)
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})

describe('suscribir y desuscribir', () => {
  it('quien se va deja de recibir; con el último se cierra la conexión', () => {
    const a = vi.fn()
    const b = vi.fn()
    const first = renderHook(() => useEventBus({ events: ['lead.updated'], onEvent: a }))
    const second = renderHook(() => useEventBus({ events: ['lead.updated'], onEvent: b }))
    const es = FakeEventSource.instances[0]
    act(() => es?.open())
    first.unmount()
    act(() => es?.emit('lead.updated', {}))
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
    expect(es?.closed).toBe(false)
    second.unmount()
    expect(es?.closed).toBe(true)
    expect(live()).toHaveLength(0)
  })

  it('el último tipo que nadie escucha se quita del SSE', () => {
    const only = renderHook(() => useEventBus({ events: ['whatsapp.status'] }))
    renderHook(() => useEventBus({ events: ['lead.updated'] }))
    const es = FakeEventSource.instances[0]
    expect(es?.listeners.get('whatsapp.status')?.size).toBe(1)
    only.unmount()
    expect(es?.listeners.get('whatsapp.status')?.size).toBe(0)
    expect(es?.listeners.get('lead.updated')?.size).toBe(1)
  })

  it('`enabled: false` no se suscribe ni abre conexión', () => {
    renderHook(() => useEventBus({ events: ['lead.updated'], enabled: false }))
    expect(FakeEventSource.instances).toHaveLength(0)
  })
})

describe('reconexión y puesta al día', () => {
  it('la primera apertura no pide ponerse al día; tras un corte, la reapertura avisa a TODOS', async () => {
    const a = vi.fn()
    const b = vi.fn()
    renderHook(() => useEventBus({ events: ['lead.updated'], onReconnect: a, background: true }))
    renderHook(() => useEventBus({ events: ['message.created'], onReconnect: b }))
    act(() => FakeEventSource.instances[0]?.open())
    expect(a).not.toHaveBeenCalled()
    act(() => FakeEventSource.instances[0]?.drop())
    // Backoff: 2 s en el primer reintento.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500)
    })
    expect(FakeEventSource.instances).toHaveLength(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(FakeEventSource.instances).toHaveLength(2)
    const second = FakeEventSource.instances[1]
    // La reapertura vuelve a escuchar los mismos tipos.
    expect(second?.listeners.get('lead.updated')?.size).toBe(1)
    act(() => second?.open())
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('sin suscriptores `background`: oculta se cierra; al volver reabre y pide ponerse al día', () => {
    const onReconnect = vi.fn()
    renderHook(() => useEventBus({ events: ['lead.updated'], onReconnect }))
    act(() => FakeEventSource.instances[0]?.open())
    act(hide)
    expect(FakeEventSource.instances[0]?.closed).toBe(true)
    act(show)
    expect(FakeEventSource.instances).toHaveLength(2)
    act(() => FakeEventSource.instances[1]?.open())
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('con un suscriptor `background` (sonido y pestaña) sigue escuchando oculta', () => {
    const fn = vi.fn()
    renderHook(() => useEventBus({ events: ['message.created'], background: true }))
    renderHook(() => useEventBus({ events: ['lead.updated'], onEvent: fn }))
    act(() => FakeEventSource.instances[0]?.open())
    act(hide)
    expect(FakeEventSource.instances[0]?.closed).toBe(false)
    act(() => FakeEventSource.instances[0]?.emit('lead.updated', {}))
    expect(fn).toHaveBeenCalledTimes(1)
    act(show)
    expect(FakeEventSource.instances).toHaveLength(1)
  })
})
