import { describe, expect, it } from 'vitest'
import {
  hasTranscriptDoubts,
  splitTranscriptDoubts,
  TRANSCRIPT_UNCLEAR,
} from '../src/transcript-doubts'

describe('tramos dudosos de una transcripción', () => {
  it('reconoce «[no se entiende]» y «[¿palabra?]», nada más', () => {
    expect(hasTranscriptDoubts(`Quiero ir ${TRANSCRIPT_UNCLEAR} el sábado`)).toBe(true)
    expect(hasTranscriptDoubts('a las [¿diez?], gracias')).toBe(true)
    expect(hasTranscriptDoubts('Hola, ¿sigue disponible?')).toBe(false)
    expect(hasTranscriptDoubts('[Imagen del cliente]')).toBe(false)
    expect(hasTranscriptDoubts('[¿?]')).toBe(false)
  })

  it('parte el texto en orden y unido da el original', () => {
    const text = 'Mi cédula es [no se entiende] y llego a las [¿diez?].'
    const pieces = splitTranscriptDoubts(text)
    expect(pieces).toEqual([
      { text: 'Mi cédula es ', doubt: false },
      { text: '[no se entiende]', doubt: true },
      { text: ' y llego a las ', doubt: false },
      { text: '[¿diez?]', doubt: true },
      { text: '.', doubt: false },
    ])
    expect(pieces.map((p) => p.text).join('')).toBe(text)
    expect(splitTranscriptDoubts('sin dudas')).toEqual([{ text: 'sin dudas', doubt: false }])
  })
})
