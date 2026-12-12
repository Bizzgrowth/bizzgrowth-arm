import { describe, expect, it } from 'vitest'
import { pinDigits, randomPin } from '../../../src/modules/copilot-voice/secrets'
import {
  lastPersonTurn,
  redactPin,
  spokenNo,
  spokenYes,
  toSpeech,
  VOICE_MAX_CHARS,
} from '../../../src/modules/copilot-voice/voice-text'

/*
 * Del texto de WhatsApp a voz, el «sí» que se OYÓ (no el que el modelo dice que oyó) y la
 * transcripción con el PIN tachado.
 */

describe('toSpeech', () => {
  it('sin negritas, viñetas, emojis ni enlaces; en frases', () => {
    const out = toSpeech(
      '*Apartamento 406* 🏠\n• Precio: *$425.000.000*\n• 3 habitaciones\n🔗 Ver publicación: https://horizonte.test/p/x/propiedades/1',
    )
    expect(out.text).toBe('Apartamento 406. Precio: $425.000.000. 3 habitaciones.')
    expect(out.hadLinks).toBe(true)
    expect(out.truncated).toBe(false)
  })

  it('las opciones numeradas se conservan («1) …»)', () => {
    expect(toSpeech('¿A cuál?\n1) Apto 406\n2) Apto 305').text).toBe(
      '¿A cuál? 1) Apto 406. 2) Apto 305.',
    )
  })

  it('lo largo se recorta en una frase y avisa', () => {
    const long = Array.from({ length: 60 }, (_, i) => `Frase número ${i} del detalle.`).join('\n')
    const out = toSpeech(long)
    expect(out.truncated).toBe(true)
    expect(out.text.length).toBeLessThanOrEqual(VOICE_MAX_CHARS)
    expect(out.text.endsWith('.')).toBe(true)
  })
})

describe('el «sí» que se oyó', () => {
  it('última frase de la PERSONA', () => {
    expect(
      lastPersonTurn([
        { role: 'person', text: 'cámbialo' },
        { role: 'agent', text: '¿Confirmas?' },
        { role: 'person', text: 'sí, hazlo' },
        { role: 'agent', text: 'Un momento' },
      ]),
    ).toBe('sí, hazlo')
    expect(lastPersonTurn([])).toBeNull()
  })

  it('sí / no claros; nada ambiguo', () => {
    for (const t of [
      'sí',
      'Sí.',
      'si, hazlo',
      'sí señor',
      'confirmo',
      'Sí, confírmalo',
      'sí por favor',
    ]) {
      expect(spokenYes(t), t).toBe(true)
    }
    for (const t of ['sí pero a 400', 'espera', 'no', 'ok', 'listo', '', 'sí no sé']) {
      expect(spokenYes(t), t).toBe(false)
    }
    for (const t of ['no', 'No, mejor no', 'cancela', 'no gracias'])
      expect(spokenNo(t), t).toBe(true)
    expect(spokenNo('no sé, cámbialo a 400')).toBe(false)
    expect(spokenYes(null)).toBe(false)
  })
})

describe('PIN', () => {
  it('se tacha en la transcripción (dígitos o palabras), no los precios', () => {
    expect(redactPin('mi pin es 4 8 2 1')).toBe('mi pin es ••••')
    expect(redactPin('es el 482913')).toBe('es el ••••')
    expect(redactPin('cuatro ocho dos uno')).toBe('••••')
    expect(redactPin('a 394.000.000 por favor')).toBe('a 394.000.000 por favor')
    expect(redactPin('el 406')).toBe('el 406')
  })

  it('dígitos de lo que transcribió el agente y PIN al azar no obvio', () => {
    expect(pinDigits('4 8-2 1')).toBe('4821')
    expect(pinDigits(4821)).toBe('4821')
    expect(pinDigits(null)).toBe('')
    for (let i = 0; i < 50; i++) expect(randomPin()).toMatch(/^\d{6}$/)
  })
})
