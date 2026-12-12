import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearViewed,
  forgetViewed,
  getViewed,
  recordView,
  resetViewedStoreForTests,
  restoreViewed,
  useRecordView,
  useViewedEntries,
  VIEWED_LIMIT,
  VIEWED_STORAGE_KEY,
} from '@/features/saved/viewed-store'

const uuid = (n: number) => `7a3e5c1d-2b4f-4e6a-8c9d-${String(n).padStart(12, '0')}`
const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n))
const ids = () => getViewed().map((e) => e.id)

beforeEach(() => resetViewedStoreForTests())

describe('vistos recientemente', () => {
  it('el más reciente primero, sin duplicados, máximo 12 y solo { id, viewedAt }', () => {
    for (let i = 1; i <= VIEWED_LIMIT + 3; i++) recordView(uuid(i), at(i))
    recordView(uuid(5).toUpperCase(), at(99))
    expect(VIEWED_LIMIT).toBe(12)
    expect(ids()).toHaveLength(12)
    expect(ids()[0]).toBe(uuid(5))
    expect(ids().filter((id) => id === uuid(5))).toHaveLength(1)
    // Se descartan los más antiguos (1–4; el 5 volvió arriba).
    expect(ids()).not.toContain(uuid(1))
    const stored = JSON.parse(localStorage.getItem(VIEWED_STORAGE_KEY) ?? '[]')
    expect(Object.keys(stored[0]).sort()).toEqual(['id', 'viewedAt'])
  })

  it('ignora ids inválidos y lo manipulado en el almacenamiento', () => {
    recordView('no-es-un-uuid')
    expect(getViewed()).toEqual([])
    localStorage.setItem(
      VIEWED_STORAGE_KEY,
      JSON.stringify([
        { id: uuid(1), viewedAt: 'ayer' },
        { id: uuid(2), viewedAt: at(1).toISOString() },
        'x',
      ]),
    )
    resetViewedStoreForTests()
    expect(ids()).toEqual([uuid(2)])
  })

  it('almacenamiento bloqueado: funciona en memoria sin romper', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('lleno', 'QuotaExceededError')
    })
    recordView(uuid(1))
    expect(ids()).toEqual([uuid(1)])
  })

  it('olvidar retirados, borrar con deshacer y sincronía entre pestañas', () => {
    recordView(uuid(1), at(1))
    recordView(uuid(2), at(2))
    recordView(uuid(3), at(3))
    forgetViewed([uuid(2)])
    expect(ids()).toEqual([uuid(3), uuid(1)])
    const before = clearViewed()
    expect(getViewed()).toEqual([])
    expect(localStorage.getItem(VIEWED_STORAGE_KEY)).toBeNull()
    recordView(uuid(4), at(4))
    restoreViewed(before)
    expect(ids()).toEqual([uuid(4), uuid(3), uuid(1)])

    const hook = renderHook(() => useViewedEntries())
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: VIEWED_STORAGE_KEY,
          newValue: JSON.stringify([{ id: uuid(9), viewedAt: at(9).toISOString() }]),
        }),
      )
    })
    expect(hook.result.current.map((e) => e.id)).toEqual([uuid(9)])
  })

  it('useRecordView registra la ficha al montarse', () => {
    renderHook(() => useRecordView(uuid(7)))
    expect(ids()).toEqual([uuid(7)])
  })
})
