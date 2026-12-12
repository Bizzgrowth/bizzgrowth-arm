import { describe, expect, it } from 'vitest'
import {
  filterOutgoing,
  MASK,
  removeBlockedSentences,
} from '../../../src/modules/messaging/output-filter'

/*
 * "Nunca decir" con bloqueo (nodo Reglas) en el filtro de salida: se quita la ORACIÓN que
 * contiene la frase, sin distinguir mayúsculas ni tildes y por palabras completas.
 */

describe('removeBlockedSentences', () => {
  it('quita solo la oración con la frase y conserva el resto y los saltos de línea', () => {
    const text = 'Hola Ana. Te damos un DESCUENTO especial hoy! ¿Quieres verlo?\n🏠 Casa Laureles'
    const r = removeBlockedSentences(text, ['descuento especial'])
    expect(r).toEqual({ text: 'Hola Ana. ¿Quieres verlo?\n🏠 Casa Laureles', removed: 1 })
  })

  it('tildes y espacios flexibles; palabras completas (no toca "descuentos" ni subpalabras)', () => {
    expect(removeBlockedSentences('La comisión es baja. Ok.', ['comision']).text).toBe('Ok.')
    expect(removeBlockedSentences('Sin   precio   final aquí.', ['precio final']).removed).toBe(1)
    expect(removeBlockedSentences('Hay descuentos.', ['descuento']).removed).toBe(0)
  })

  it('sin frases o sin coincidencias, el texto queda idéntico', () => {
    expect(removeBlockedSentences('Hola.  Chao', [])).toEqual({ text: 'Hola.  Chao', removed: 0 })
    expect(removeBlockedSentences('Hola. Chao', ['otra cosa'])).toEqual({
      text: 'Hola. Chao',
      removed: 0,
    })
  })

  it('si todas las oraciones caen, el texto queda vacío (el pipeline responde la contingencia)', () => {
    expect(removeBlockedSentences('Te rebajo el precio.', ['rebajo']).text).toBe('')
  })

  it('no rompe los decimales ni las cifras con puntos', () => {
    const r = removeBlockedSentences('Vale $450.000.000 y mide 3.5 m. Descuento ya.', ['descuento'])
    expect(r.text).toBe('Vale $450.000.000 y mide 3.5 m.')
  })
})

describe('filterOutgoing con frases bloqueadas', () => {
  it('combina el bloqueo con el enmascarado de datos privados y deja hallazgos never_say', () => {
    const r = filterOutgoing('Llama a Pedro Pérez Gómez. Hay rebaja especial.', {
      privateNames: ['Pedro Pérez Gómez'],
      blockedPhrases: ['rebaja especial', null, ''],
    })
    expect(r.text).toBe(`Llama a ${MASK}.`)
    expect(r.findings.map((f) => f.kind).sort()).toEqual(['name', 'never_say'])
  })
})
