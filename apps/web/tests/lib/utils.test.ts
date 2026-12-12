import { describe, expect, it } from 'vitest'
import { contactInitials, initials, normalizeText } from '../../src/lib/utils'

describe('utilidades', () => {
  it('initials y normalizeText', () => {
    expect(initials('Ana María Gómez')).toBe('AM')
    expect(initials('')).toBe('')
    expect(initials('+57 310 582 2153')).toBe('')
    expect(normalizeText('  Médellín ÁREA ')).toBe('medellin area')
  })

  it('contactInitials: nombre, luego @usuario, luego 2 últimos dígitos; nunca «?» ni «#»', () => {
    expect(contactInitials({ name: 'Carlos D', phone: '+573000000001' })).toBe('CD')
    expect(contactInitials({ name: null, handle: '@carlosd', phone: '+573000000001' })).toBe('C')
    expect(contactInitials({ name: null, phone: '+573187770303' })).toBe('03')
    expect(contactInitials({ name: '+57 318 777 0303' })).toBe('03')
    expect(contactInitials({})).toBe('')
  })
})
