import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDebouncedValue } from '@/components/shared/use-debounced-value'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useDebouncedValue', () => {
  it('solo entrega el texto cuando se deja de escribir', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 300), {
      initialProps: { v: '' },
    })
    rerender({ v: 'ca' })
    rerender({ v: 'casa' })
    act(() => vi.advanceTimersByTime(200))
    expect(result.current).toBe('')
    act(() => vi.advanceTimersByTime(100))
    expect(result.current).toBe('casa')
  })

  it('vaciar la búsqueda se aplica al instante', () => {
    const { result, rerender } = renderHook(({ v }) => useDebouncedValue(v, 300), {
      initialProps: { v: 'casa' },
    })
    rerender({ v: '' })
    expect(result.current).toBe('')
  })
})
