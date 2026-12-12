import { describe, expect, it } from 'vitest'
import { slugToTitle } from '../../src/lib/slug'

describe('slugToTitle', () => {
  it('convierte el slug en un título legible', () => {
    expect(slugToTitle('inmobiliaria-los-andes')).toBe('Inmobiliaria Los Andes')
    expect(slugToTitle('--sol--')).toBe('Sol')
  })
})
