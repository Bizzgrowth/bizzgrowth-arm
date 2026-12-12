import { describe, expect, it } from 'vitest'
import { bucketStart, bucketStarts, rowCost } from '../../../src/modules/ai-providers/spend'

/* cálculo del costo y de los períodos del gasto (sin base). */

const cost = (r: Partial<Parameters<typeof rowCost>[0]>) =>
  rowCost({
    tokensIn: 0,
    tokensCached: 0,
    tokensOut: 0,
    input: null,
    cached: null,
    output: null,
    ...r,
  })

describe('rowCost', () => {
  it('entrada fresca + caché + salida, en USD por millón', () => {
    const c = cost({
      tokensIn: 1_000_000,
      tokensCached: 400_000,
      tokensOut: 100_000,
      input: 0.3,
      cached: 0.006,
      output: 1.2,
    })
    expect(c).toBeCloseTo(0.6 * 0.3 + 0.4 * 0.006 + 0.1 * 1.2, 10)
  })

  it('sin precio de caché usa el de entrada; sin precio de entrada o salida → null', () => {
    expect(cost({ tokensIn: 1_000_000, tokensCached: 1_000_000, input: 2, output: 8 })).toBe(2)
    expect(cost({ tokensIn: 1, tokensOut: 1, output: 1 })).toBeNull()
    expect(cost({ tokensIn: 1, tokensOut: 1, input: 1 })).toBeNull()
  })

  it('caché mayor que la entrada no da negativo', () => {
    expect(
      cost({ tokensIn: 100, tokensCached: 500, input: 1, cached: 0.5, output: 1 }),
    ).toBeCloseTo(0.00005, 10)
  })
})

describe('períodos', () => {
  it('inicio de semana (lunes), mes y año', () => {
    expect(bucketStart('2026-11-28', 'week')).toBe('2026-11-23')
    expect(bucketStart('2026-11-23', 'week')).toBe('2026-11-23')
    expect(bucketStart('2026-11-29', 'week')).toBe('2026-11-23')
    expect(bucketStart('2026-11-28', 'month')).toBe('2026-11-01')
    expect(bucketStart('2026-11-28', 'year')).toBe('2026-01-01')
    expect(bucketStart('2026-11-28', 'day')).toBe('2026-11-28')
  })

  it('todos los períodos del rango, incluidos los vacíos', () => {
    expect(bucketStarts('2026-11-26', '2026-11-28', 'day')).toEqual([
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
    ])
    expect(bucketStarts('2026-01-15', '2026-03-02', 'month')).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
    ])
    expect(bucketStarts('2024-02-29', '2026-01-01', 'year')).toHaveLength(3)
  })
})
