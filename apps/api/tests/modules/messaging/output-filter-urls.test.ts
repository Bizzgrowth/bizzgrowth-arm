import { describe, expect, it } from 'vitest'
import { filterOutgoing, MASK } from '../../../src/modules/messaging/output-filter'

/*
 * () — Un enlace propio (catálogo, ficha) nunca se rompe: los números dentro de
 * una URL de `PUBLIC_APP_URL` no son teléfonos ni cédulas (A03: `priceMax=[dato privado]`). Fuera
 * de esas URL todo se enmascara igual que antes, también un teléfono escondido en un enlace ajeno.
 */

const OWN = 'https://inmobiliaria.example.com'
const ctx = { ownUrls: [OWN] }

describe('filtro de salida: enlaces propios intactos', () => {
  it('catálogo con precio máximo y mínimo (A03)', () => {
    const link = `${OWN}/p/arm-demo?bedrooms=2&priceMin=250000000&priceMax=350000000`
    const text = `Mira las opciones aquí: ${link}`
    const r = filterOutgoing(text, ctx)
    expect(r.text).toBe(text)
    expect(r.findings).toEqual([])
  })

  it('ficha con id numérico largo y el enlace al final de una oración o entre paréntesis', () => {
    const ficha = `${OWN}/p/horizonte/propiedades/1234567890`
    for (const text of [
      `Te dejo la ficha: ${ficha}.`,
      `La ficha (${ficha}) tiene fotos`,
      `*Apto 204*\n${ficha}\n¿Te gustaría visitarlo?`,
    ]) {
      expect(filterOutgoing(text, ctx).text).toBe(text)
    }
  })

  it('mayúsculas en el dominio y barra final en la configuración', () => {
    const text = `Ver: HTTPS://Inmobiliaria.example.com/p/x?priceMax=450000000`
    expect(filterOutgoing(text, { ownUrls: [`${OWN}/`] }).text).toBe(text)
  })

  it('el teléfono fuera del enlace sí se enmascara, en el mismo mensaje', () => {
    const link = `${OWN}/p/horizonte?priceMax=350000000`
    const r = filterOutgoing(`Catálogo: ${link} y el dueño: 300 444 0001`, ctx)
    expect(r.text).toBe(`Catálogo: ${link} y el dueño: ${MASK}`)
    expect(r.findings.map((f) => f.kind)).toEqual(['phone'])
  })

  it('un enlace AJENO con un teléfono en la consulta se sigue enmascarando', () => {
    const r = filterOutgoing('Escríbele aquí: https://otro.com/chat?phone=3004440001', ctx)
    expect(r.text).not.toContain('3004440001')
    expect(r.findings.map((f) => f.kind)).toEqual(['phone'])
  })

  it('sin `ownUrls` el comportamiento es el de antes', () => {
    const r = filterOutgoing(`${OWN}/p/x?priceMax=350000000`)
    expect(r.text).toContain(MASK)
  })

  it('un dominio que solo EMPIEZA igual no cuenta como propio', () => {
    const r = filterOutgoing(`${OWN}.evil.com/x?tel=3004440001`, ctx)
    expect(r.text).not.toContain('3004440001')
  })
})
