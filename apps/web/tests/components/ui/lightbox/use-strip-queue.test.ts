import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  byDistance,
  STRIP_CONCURRENCY,
  useStripQueue,
} from '../../../../src/components/ui/lightbox/use-strip-queue'

const sorted = (s: ReadonlySet<number>) => [...s].sort((a, b) => a - b)

describe('cola de la tira del visor', () => {
  it('orden por cercanía a la foto actual', () => {
    expect(byDistance(3, 7)).toEqual([3, 4, 2, 5, 1, 6, 0])
    expect(byDistance(0, 4)).toEqual([0, 1, 2, 3])
    expect(byDistance(3, 4)).toEqual([3, 2, 1, 0])
  })

  it('no pide nada hasta que llega la foto actual; luego de a 3, las más cercanas', () => {
    const loadable = Array(10).fill(true)
    const { result, rerender } = renderHook(
      ({ active, index }) => useStripQueue(loadable, index, active),
      { initialProps: { active: false, index: 5 } },
    )
    expect(result.current.requested.size).toBe(0)
    rerender({ active: true, index: 5 })
    expect(STRIP_CONCURRENCY).toBe(3)
    expect(sorted(result.current.requested)).toEqual([4, 5, 6])
    // Al terminar una, entra la siguiente más cercana.
    act(() => result.current.settle(5))
    expect(sorted(result.current.requested)).toEqual([4, 5, 6, 7])
  })

  it('mientras la foto nueva no llega, no admite más (las pedidas siguen)', () => {
    const loadable = Array(10).fill(true)
    const { result, rerender } = renderHook(
      ({ active, index }) => useStripQueue(loadable, index, active),
      { initialProps: { active: true, index: 0 } },
    )
    expect(sorted(result.current.requested)).toEqual([0, 1, 2])
    rerender({ active: false, index: 8 })
    act(() => {
      result.current.settle(0)
      result.current.settle(1)
    })
    expect(sorted(result.current.requested)).toEqual([0, 1, 2])
    rerender({ active: true, index: 8 })
    expect(sorted(result.current.requested)).toEqual([0, 1, 2, 8, 9])
  })

  it('las que no tienen imagen no ocupan turno', () => {
    const loadable = [true, false, false, true, true]
    const { result } = renderHook(() => useStripQueue(loadable, 0, true))
    expect(sorted(result.current.requested)).toEqual([0, 3, 4])
  })
})
