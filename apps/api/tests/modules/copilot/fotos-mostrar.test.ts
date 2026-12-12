import { describe, expect, it } from 'vitest'
import { photoNumbersFromText, sentPhotosText } from '../../../src/modules/copilot/actions/photos'

/*
 * Producción: «¿qué fotos tiene el 101?» mandó 10 fotos seguidas (spam) y «sí, muéstrala»
 * (la 37) volvió a mandar las primeras 10. Ahora solo se mandan las que se piden por número.
 */
describe('números de foto pedidos en el texto', () => {
  const title = 'Apartamento 101 · Chía'
  it('«la 37», «la última» y «la portada»', () => {
    expect(photoNumbersFromText('muéstrame la 37', 37, title)).toEqual([37])
    expect(photoNumbersFromText('cuál es la última foto', 37, title)).toEqual([37])
    expect(photoNumbersFromText('la portada', 37, title)).toEqual([1])
    expect(photoNumbersFromText('la 2 y la 5', 37, title)).toEqual([2, 5])
  })
  it('ignora el número del apartamento y los que no existen', () => {
    expect(photoNumbersFromText('qué fotos tiene el 101?', 37, title)).toEqual([])
    expect(photoNumbersFromText('muéstrame la 90', 37, title)).toEqual([])
    expect(photoNumbersFromText('fotos del 101', 120, title)).toEqual([])
  })
})

/** frase natural tras enviar fotos, sin nombre ni código interno del apartamento. */
describe('frase tras enviar fotos', () => {
  it('una sola, la portada y la última', () => {
    expect(sentPhotosText([3], [], 36)).toBe('Te mandé la 3 de 36.')
    expect(sentPhotosText([1], [], 36)).toBe('Te mandé la 1 (portada) de 36.')
    expect(sentPhotosText([36], [], 36)).toBe('Te mandé la 36 (la última) de 36.')
  })
  it('varias: portada y última etiquetadas', () => {
    expect(sentPhotosText([1, 36], [], 36)).toBe(
      'Te mandé la 1 (portada) y la 36 (la última) de 36.',
    )
    expect(sentPhotosText([2, 5, 36], [], 36)).toBe(
      'Te mandé la 2, la 5 y la 36 (la última) de 36.',
    )
  })
  it('alguna no salió, ninguna salió y tope por respuesta', () => {
    expect(sentPhotosText([1], [36], 36)).toBe(
      'Te mandé la 1 (portada) de 36. No se pudo enviar la 36 (la última).',
    )
    expect(sentPhotosText([2], [4, 5], 36)).toContain('No se pudieron enviar la 4 y la 5.')
    expect(sentPhotosText([], [2], 36)).toBe('No pude enviar las fotos.')
    expect(sentPhotosText([1, 2, 3], [], 36, 2)).toContain('Son máximo 3 por respuesta')
  })
  it('nunca lleva el nombre ni el código de la publicación', () => {
    expect(sentPhotosText([1, 36], [], 36)).not.toMatch(/PROP-|Apto|\*/)
  })
})
