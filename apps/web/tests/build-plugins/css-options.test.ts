import { describe, expect, it } from 'vitest'
import { assetsInlineLimit, CSS_TARGET } from '../../build-plugins/css-options'

/*
 * Lo que había llevado el CSS del arranque del panel al límite (37 KB gzip) no eran las
 * utilidades sino (1) una fuente incrustada en base64 y (2) los respaldos rgb + `@supports
 * (color: lab())` de cada color oklch. Estas opciones del build lo evitan.
 */

describe('opciones de CSS del build', () => {
  it('ninguna fuente se incrusta en el CSS', () => {
    for (const font of [
      '/x/plus-jakarta-sans-cyrillic-ext-wght-normal.woff2',
      '/x/fuente.woff',
      '/x/fuente.ttf',
      '/x/fuente.otf',
    ]) {
      expect(assetsInlineLimit(font)).toBe(false)
    }
  })

  it('el resto sigue el límite por defecto de Vite', () => {
    expect(assetsInlineLimit('/x/icono.svg')).toBeUndefined()
    expect(assetsInlineLimit('/x/foto.webp')).toBeUndefined()
  })

  it('CSS para el mínimo de Tailwind 4 (sin respaldos de oklch para Chrome 110)', () => {
    expect(CSS_TARGET).toEqual(expect.arrayContaining(['chrome111', 'edge111', 'safari16.4']))
    for (const t of CSS_TARGET.filter((x) => /^(chrome|edge)\d/.test(x))) {
      expect(Number(t.replace(/\D+/, ''))).toBeGreaterThanOrEqual(111)
    }
  })
})
