import { describe, expect, it } from 'vitest'
import { isIndexablePath } from '../src/seo'

describe('rutas indexables', () => {
  it('solo portal, legales y catálogo público', () => {
    for (const p of [
      '/',
      '/publica-con-nosotros',
      '/terms',
      '/privacy',
      '/aviso-de-privacidad',
      '/transmision-de-datos',
      '/p/andina',
      '/p/andina/propiedades/x?y=1',
    ]) {
      expect(isIndexablePath(p)).toBe(true)
    }
    for (const p of [
      '/login',
      '/dashboard',
      '/settings?tab=seguridad',
      '/p/',
      '/api/health',
      '/nosotros/otra',
      // Retiradas (redirigen a /publica-con-nosotros): no indexables.
      '/inmobiliarias',
      '/register',
    ]) {
      expect(isIndexablePath(p)).toBe(false)
    }
  })
})
