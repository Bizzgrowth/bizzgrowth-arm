import { describe, expect, it } from 'vitest'
import { safeRedirect } from '../../src/lib/safe-redirect'

describe('safeRedirect', () => {
  it('solo acepta rutas internas', () => {
    expect(safeRedirect('/leads?x=1')).toBe('/leads?x=1')
    expect(safeRedirect('//evil.example')).toBeUndefined()
    expect(safeRedirect('/\\evil.example')).toBeUndefined()
    expect(safeRedirect('https://evil.example')).toBeUndefined()
    expect(safeRedirect(undefined)).toBeUndefined()
  })
})
