import { describe, expect, it, vi } from 'vitest'
import {
  formatBytes,
  formatDecimal,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
} from '../../../src/components/shared/formatters'
import { formatArea } from '../../../src/features/public-catalog/format'

describe('formateadores (se crean al primer uso, una sola vez)', () => {
  it('formatean en español de Colombia', () => {
    expect(formatInteger(1234567)).toBe('1.234.567')
    expect(formatDecimal(2.35)).toMatch(/^2,[34]$/)
    expect(formatMoney(1_500_000)).toContain('1.500.000')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatArea(1250)).toBe('1.250 m²')
    expect(formatArea(null)).toBeNull()
  })

  it('el dinero compacto agrupa miles como en Colombia ($9.080 M, no $9080 M)', () => {
    expect(formatMoneyCompact(9_080_000_000)).toBe('$9.080\u00a0M')
    expect(formatMoneyCompact(38_800_000)).toBe('$38,8\u00a0M')
  })

  it('reutilizan el mismo Intl.NumberFormat en llamadas sucesivas', () => {
    const spy = vi.spyOn(Intl, 'NumberFormat')
    formatArea(80)
    formatMoney(1)
    const created = spy.mock.calls.length
    for (let i = 0; i < 20; i++) {
      formatArea(80 + i)
      formatMoney(i)
    }
    expect(spy.mock.calls.length).toBe(created)
    spy.mockRestore()
  })
})
