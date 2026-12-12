import { SAVED_MAX } from '@inmobiliaria/contracts'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearSaved,
  getSaved,
  isSaved,
  parseSaved,
  removeSaved,
  resetSavedStoreForTests as reset,
  restoreSaved,
  SAVED_LIMIT,
  SAVED_STORAGE_KEY,
  type SavedInput,
  toggleSaved,
  useIsSaved,
  useSavedCount,
} from '@/features/saved/saved-store'

const uuid = (n: number) => `7a3e5c1d-2b4f-4e6a-8c9d-${String(n).padStart(12, '0')}`
const input = (n: number): SavedInput => ({
  id: uuid(n),
  slug: 'andina',
  snap: {
    title: `Inmueble ${n}`,
    propertyType: 'apartment',
    zone: 'Laureles',
    city: 'Medellín',
    cover: '/media/a.jpg',
  },
})
const stored = () => JSON.parse(localStorage.getItem(SAVED_STORAGE_KEY) ?? '[]') as { id: string }[]

beforeEach(() => reset())

describe('store de guardados', () => {
  it('guarda, quita y persiste con la clave versionada, el más reciente primero', () => {
    expect(toggleSaved(input(1), new Date('2026-11-01T10:00:00Z'))).toBe('saved')
    expect(toggleSaved(input(2), new Date('2026-11-02T10:00:00Z'))).toBe('saved')
    expect(getSaved().map((e) => e.id)).toEqual([uuid(2), uuid(1)])
    expect(stored().map((e) => e.id)).toEqual([uuid(2), uuid(1)])
    expect(isSaved(uuid(1).toUpperCase())).toBe(true)
    expect(toggleSaved(input(1))).toBe('removed')
    expect(stored().map((e) => e.id)).toEqual([uuid(2)])
    clearSaved()
    expect(localStorage.getItem(SAVED_STORAGE_KEY)).toBeNull()
  })

  it('máximo 100 (= contracts): el 101 no entra ni descarta otro', () => {
    expect(SAVED_LIMIT).toBe(SAVED_MAX)
    for (let i = 1; i <= SAVED_LIMIT; i++) toggleSaved(input(i))
    expect(toggleSaved(input(999))).toBe('full')
    expect(getSaved()).toHaveLength(SAVED_LIMIT)
    expect(isSaved(uuid(999))).toBe(false)
  })

  it('almacenamiento bloqueado (modo privado): funciona en memoria y no rompe nada', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('lleno', 'QuotaExceededError')
    })
    expect(getSaved()).toEqual([])
    expect(toggleSaved(input(1))).toBe('saved')
    expect(isSaved(uuid(1))).toBe(true)
    removeSaved(uuid(1))
    expect(getSaved()).toEqual([])
  })

  it('datos corruptos o manipulados: se ignora lo inválido (ids, URLs peligrosas, duplicados)', () => {
    expect(parseSaved('no es json')).toEqual([])
    expect(parseSaved('{"a":1}')).toEqual([])
    const list = parseSaved(
      JSON.stringify([
        { id: 'no-uuid', slug: 'x', savedAt: '2026-11-01T00:00:00Z', snap: {} },
        { id: uuid(1), slug: 'x', savedAt: 'ayer', snap: {} },
        {
          id: uuid(2),
          slug: 'andina',
          savedAt: '2026-11-01T00:00:00Z',
          snap: { title: 'Casa', cover: 'javascript:alert(1)' },
        },
        { id: uuid(3), slug: 'otra', savedAt: '2026-10-30T00:00:00Z', snap: {} },
        // Duplicado: gana el más reciente (misma regla que "Vistos recientemente").
        { id: uuid(3), slug: 'nueva', savedAt: '2026-11-02T00:00:00Z', snap: {} },
      ]),
    )
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ id: uuid(3), slug: 'nueva', snap: { title: 'Inmueble' } })
    expect(list[1]).toMatchObject({
      id: uuid(2),
      slug: 'andina',
      snap: { title: 'Casa', cover: null },
    })
  })

  it('otra pestaña cambia los guardados: los componentes se enteran (evento storage)', () => {
    const count = renderHook(() => useSavedCount())
    const one = renderHook(() => useIsSaved(uuid(7)))
    expect(count.result.current).toBe(0)
    const value = JSON.stringify([{ ...input(7), savedAt: '2026-11-03T00:00:00Z' }])
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: SAVED_STORAGE_KEY, newValue: value }))
    })
    expect(count.result.current).toBe(1)
    expect(one.result.current).toBe(true)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }))
    })
    expect(count.result.current).toBe(0)
  })

  it('deshacer devuelve lo quitado a su sitio por fecha', () => {
    toggleSaved(input(1), new Date('2026-11-01T00:00:00Z'))
    toggleSaved(input(2), new Date('2026-11-02T00:00:00Z'))
    toggleSaved(input(3), new Date('2026-11-03T00:00:00Z'))
    const all = [...getSaved()]
    const middle = all[1]
    if (!middle) throw new Error('sin guardado')
    removeSaved(middle.id)
    restoreSaved(middle)
    expect(getSaved().map((e) => e.id)).toEqual([uuid(3), uuid(2), uuid(1)])
    clearSaved()
    restoreSaved(all)
    expect(getSaved()).toHaveLength(3)
  })
})
