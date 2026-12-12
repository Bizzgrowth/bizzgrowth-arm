import { assistantVoiceConfigSchema } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import {
  isSensitive,
  rollOf,
  sentencesOf,
  shouldSpeak,
  splitForVoice,
} from '../../../src/modules/voice/rules'

const voice = {
  voice_id: 'v1',
  name: 'Valentina',
  gender: 'female' as const,
  accent: null,
  preview_url: null,
}
const cfg = (over: Record<string, unknown> = {}) =>
  assistantVoiceConfigSchema.parse({ enabled: true, voices: [voice], ...over })

describe('reglas de la voz', () => {
  it('lo que lleva precio, enlace, lista, número largo, dirección o cita va siempre por texto', () => {
    const sensibles = [
      'El valor es $431.290.000.',
      'Mira la ficha en https://horizonte.test/p/302.',
      '- Alcoba principal con baño',
      '1) Apto Mirador del Parque 302',
      'Escríbeme a juan@correo.com si prefieres.',
      'Tu cédula es 1020304050, ¿cierto?',
      'Está en la carrera 7 # 45-10 de Chía.',
      'Quedó agendada tu visita el sábado a las 10:30.',
      'Cuesta 450 millones.',
    ]
    for (const s of sensibles) expect(isSensitive(s), s).toBe(true)
    const libres = ['¡Hola! Con gusto te ayudo.', 'Claro, cuéntame qué zona te gusta.']
    for (const s of libres) expect(isSensitive(s), s).toBe(false)
  })

  it('separa lo hablado (conversacional) de lo que va en texto, en su orden', () => {
    const r = splitForVoice(
      'Claro que sí, con gusto. El apartamento cuesta $431.290.000. ¿Te gustaría verlo esta semana?',
      400,
    )
    expect(r.spoken).toBe('Claro que sí, con gusto. ¿Te gustaría verlo esta semana?')
    expect(r.rest).toBe('El apartamento cuesta $431.290.000.')
  })

  it('un mensaje solo de datos no tiene audio', () => {
    const r = splitForVoice('- Casa 1: $300.000.000\n- Casa 2: $350.000.000', 400)
    expect(r.spoken).toBe('')
    expect(r.rest).toContain('Casa 1')
  })

  it('el largo máximo corta el audio y el resto sale en texto', () => {
    const largo = 'Esta es una frase conversacional bastante larga para la prueba. '
      .repeat(20)
      .trim()
    const r = splitForVoice(largo, 150)
    expect(r.spoken.length).toBeLessThanOrEqual(150)
    expect(r.spoken.length).toBeGreaterThan(0)
    expect(sentencesOf(r.rest).length).toBeGreaterThan(0)
  })

  it('quita el formato de WhatsApp y los emojis del audio', () => {
    expect(splitForVoice('¡Hola *Juan*! 😊 Un gusto.', 400).spoken).toBe('¡Hola Juan! Un gusto.')
  })

  it('cuándo hablar: apagado, audio del cliente, porcentaje y siempre', () => {
    const t = { inboundAudio: false, roll: 40 }
    expect(shouldSpeak(cfg({ trigger: 'off' }), { ...t, inboundAudio: true })).toBe(false)
    expect(shouldSpeak(cfg({ trigger: 'on_audio' }), t)).toBe(false)
    expect(shouldSpeak(cfg({ trigger: 'on_audio' }), { ...t, inboundAudio: true })).toBe(true)
    expect(shouldSpeak(cfg({ trigger: 'percent', percent: 50 }), t)).toBe(true)
    expect(shouldSpeak(cfg({ trigger: 'percent', percent: 50 }), { ...t, roll: 50 })).toBe(false)
    expect(shouldSpeak(cfg({ trigger: 'always' }), t)).toBe(true)
    expect(shouldSpeak(cfg({ trigger: 'always', enabled: false }), t)).toBe(false)
    expect(shouldSpeak(cfg({ trigger: 'always', voices: [] }), t)).toBe(false)
    expect(shouldSpeak(cfg({ trigger: 'off' }), { ...t, force: true })).toBe(true)
  })

  it('el número del turno es estable y va de 0 a 99', () => {
    expect(rollOf('conv:msg')).toBe(rollOf('conv:msg'))
    const rolls = Array.from({ length: 200 }, (_, i) => rollOf(`c:${i}`))
    expect(rolls.every((n) => n >= 0 && n < 100)).toBe(true)
    const below50 = rolls.filter((n) => n < 50).length
    expect(below50).toBeGreaterThan(60)
    expect(below50).toBeLessThan(140)
  })
})
