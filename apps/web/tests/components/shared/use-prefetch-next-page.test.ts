import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePrefetchNextPage } from '@/components/shared/use-prefetch-next-page'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('usePrefetchNextPage', () => {
  it('precarga la página siguiente y nunca después de la última', () => {
    const prefetch = vi.fn()
    const { rerender } = renderHook(
      ({ page }) => usePrefetchNextPage(page, 3, prefetch, 'filtros'),
      { initialProps: { page: 1 } },
    )
    act(() => vi.advanceTimersByTime(2000))
    expect(prefetch).toHaveBeenLastCalledWith(2)
    rerender({ page: 3 })
    act(() => vi.advanceTimersByTime(2000))
    expect(prefetch).toHaveBeenCalledTimes(1)
  })
})
