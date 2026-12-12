import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Avisos agrupados: el mismo aviso repetido mientras sigue en pantalla actualiza
 * el que ya está con un contador en vez de apilar copias; pasado su tiempo vuelve a contar desde 1.
 */

const success = vi.fn()
vi.mock('sonner', () => ({ toast: { success, error: vi.fn(), dismiss: vi.fn() } }))

const { toast, TOAST_MS } = await import('@/lib/toast')

beforeEach(() => {
  success.mockClear()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('toast agrupado', () => {
  it('repetido en pantalla: el mismo aviso con contador; después de su tiempo, de nuevo sin contador', () => {
    toast.success('Conversación devuelta al Empleado IA')
    toast.success('Conversación devuelta al Empleado IA')
    toast.success('Conversación devuelta al Empleado IA')
    const id = 'success:Conversación devuelta al Empleado IA'
    expect(success.mock.calls).toEqual([
      ['Conversación devuelta al Empleado IA', { id }],
      ['Conversación devuelta al Empleado IA (×2)', { id }],
      ['Conversación devuelta al Empleado IA (×3)', { id }],
    ])
    vi.advanceTimersByTime(TOAST_MS + 1)
    toast.success('Conversación devuelta al Empleado IA')
    expect(success.mock.calls.at(-1)).toEqual(['Conversación devuelta al Empleado IA', { id }])
  })

  it('con un id propio no agrupa (lo decide quien llama)', () => {
    toast.success('Hecho', { id: 'mio' })
    toast.success('Hecho', { id: 'mio' })
    expect(success.mock.calls).toEqual([
      ['Hecho', { id: 'mio' }],
      ['Hecho', { id: 'mio' }],
    ])
  })
})
