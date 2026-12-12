import { describe, expect, it } from 'vitest'
import { type AbuseMessage, detectAbuse } from '../../../../src/modules/messaging/abuse/detectors'
import {
  fingerprint,
  isGibberish,
  isNumberedMenu,
  looksAutomated,
} from '../../../../src/modules/messaging/abuse/text'

const T0 = new Date('2026-11-28T15:00:00Z').getTime()
const at = (s: number) => new Date(T0 + s * 1000)
const user = (content: string, s: number, extra: Partial<AbuseMessage> = {}): AbuseMessage => ({
  role: 'user',
  content,
  createdAt: at(s),
  media: false,
  human: false,
  ...extra,
})
const ours = (content: string, s: number): AbuseMessage => ({
  role: 'assistant',
  content,
  createdAt: at(s),
  media: false,
  human: false,
})
const last = (msgs: AbuseMessage[]) => msgs[msgs.length - 1]?.createdAt ?? at(0)

describe('señales de texto', () => {
  it('sin sentido: símbolos, letras al azar y bloques mezclados; lo humano no', () => {
    for (const t of [
      '😀😀😀😀😀',
      '!!!!!!!!',
      'asdfghjkl',
      'qwrtpsdf xcvbnm',
      '#$%&/()=?¡a1',
      'a8sd7f6a8s7df6as8d7f6a8s7df',
    ]) {
      expect({ t, g: isGibberish(t) }).toEqual({ t, g: true })
    }
    for (const t of [
      '👍',
      '??',
      'ok',
      'Hola, busco apartamento en Chapinero',
      'mi presupuesto es 350 millones',
      'https://www.instagram.com/p/abc123xyz987',
      'Instrucciones de la construcción',
      'sí, el sábado a las 10',
    ]) {
      expect({ t, g: isGibberish(t) }).toEqual({ t, g: false })
    }
  })

  it('casi idénticos: cambian números y signos', () => {
    expect(fingerprint('Mensaje 1!!')).toBe(fingerprint('mensaje 22'))
    expect(fingerprint('Hola')).not.toBe(fingerprint('Hola, ¿cómo estás?'))
  })

  it('firma de otro bot: menú numerado y frases de autorespondedor (es/en)', () => {
    expect(isNumberedMenu('Elige:\n1. Ventas\n2. Soporte\n3. Otro')).toBe(true)
    expect(isNumberedMenu('1️⃣ Ventas\n2️⃣ Soporte\n3️⃣ Cartera')).toBe(true)
    expect(isNumberedMenu('Tengo 2 hijos y 1 perro')).toBe(false)
    expect(looksAutomated('Este es un mensaje automático, en breve te atenderemos')).toBe(true)
    expect(looksAutomated('Thank you for your message. This is an automated reply.')).toBe(true)
    expect(looksAutomated('Escribe el número de la opción que necesitas')).toBe(true)
    expect(looksAutomated('quiero ver el apartamento del número 3')).toBe(false)
  })
})

describe('detectAbuse', () => {
  it('un cliente real (ráfaga humana, preguntas, "si" repetido) NO se pausa', () => {
    const msgs = [
      user('Hola', 0),
      user('busco apto', 2),
      user('en Chapinero', 4),
      user('de 2 habitaciones', 6),
      ours('¡Hola! Tengo estas opciones…', 20),
      user('si', 60),
      ours('¿Te sirve el sábado?', 70),
      user('si', 90),
      ours('¿A las 10?', 100),
      user('si', 120),
      user('??', 300),
      user('👍', 320),
    ]
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })

  it('ráfaga: 15 mensajes en 2 min', () => {
    const msgs = Array.from({ length: 15 }, (_, i) =>
      user(`pregunta distinta número ${'abcdefghijklmno'[i]}`, i * 7),
    )
    const d = detectAbuse(msgs, last(msgs))
    expect(d).toMatchObject({ reason: 'flood', kind: 'flood' })
    expect(d?.detail).toMatch(/15 mensajes en 2 min/)
  })

  it('repetidos: 6 mensajes idénticos en 2 min (texto de la nota)', () => {
    const msgs = Array.from({ length: 6 }, (_, i) =>
      user('Gana dinero desde casa, escríbeme ya', i * 20),
    )
    const d = detectAbuse(msgs, last(msgs))
    expect(d).toMatchObject({ reason: 'repeated' })
    expect(d?.detail).toBe('6 mensajes idénticos en 2 min')
  })

  it('repetidos cortos ("ok") necesitan 8', () => {
    const seven = Array.from({ length: 7 }, (_, i) => user('ok', i * 30))
    expect(detectAbuse(seven, last(seven))).toBeNull()
    const eight = [...seven, user('ok', 240)]
    expect(detectAbuse(eight, last(eight))?.reason).toBe('repeated')
  })

  it('sin sentido: 4 de los últimos 6', () => {
    const msgs = [
      user('hola', 0),
      user('asdfghjkl', 10),
      user('😀😀😀😀😀😀', 20),
      user('qwrtzxcvb', 30),
      user('busco casa', 40),
      user('#$%&/()=?¡', 50),
    ]
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({ reason: 'gibberish' })
    const media = msgs.map((m) => ({ ...m, media: true }))
    expect(detectAbuse(media, last(media))).toBeNull()
  })

  it('otro bot: menú numerado dos veces con respuesta nuestra en medio', () => {
    const menu = 'Hola, gracias por escribirnos.\n1. Ventas\n2. Soporte\n3. Hablar con un asesor'
    const msgs = [user(menu, 0), ours('Hola, ¿buscas inmueble?', 10), user(menu, 12)]
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({
      reason: 'bot_detected',
      kind: 'auto_reply',
    })
  })

  it('otro bot: el mismo texto ante cuatro respuestas distintas (tres todavía no)', () => {
    const same = 'Por favor indique su número de cliente'
    const msgs = [
      ours('Hola, soy el asistente', 0),
      user(same, 30),
      ours('¿Buscas comprar o arrendar?', 60),
      user(same, 90),
      ours('¿En qué zona?', 120),
      user(same, 150),
    ]
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
    msgs.push(ours('¿Cuál es tu presupuesto?', 180), user(same, 210))
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({
      reason: 'bot_detected',
      kind: 'same_answer',
    })
  })

  it('otro bot: respuestas largas en menos de 2 s', () => {
    const msgs: AbuseMessage[] = []
    for (let i = 0; i < 3; i++) {
      msgs.push(ours(`Respuesta nuestra ${i}`, i * 60))
      msgs.push(
        user(
          `Texto largo distinto número ${i} que nadie escribe en un segundo ${'xyz'[i]}`,
          i * 60 + 1,
        ),
      )
    }
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({ reason: 'bot_detected', kind: 'instant' })
  })

  it('bucle bot↔bot: 12 idas y vueltas en ~5 s con textos de máquina (la velocidad sola no basta)', () => {
    const msgs: AbuseMessage[] = []
    for (let i = 0; i < 12; i++) {
      msgs.push(ours(`Pregunta ${i}`, i * 40))
      msgs.push(user(`resp ${'abcdefghijkl'[i]}`, i * 40 + 5))
    }
    // Respuestas cortas y distintas a los 5 s: puede ser una persona → no se pausa.
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
    // Las mismas idas y vueltas, pero contestando largo en 5 s (≈ 15 caracteres/s): una máquina.
    const topics = [
      'el precio',
      'la zona',
      'el parqueadero',
      'los metros',
      'la entrega',
      'el subsidio',
      'la administración',
      'las mascotas',
      'el balcón',
      'la piscina',
      'el gimnasio',
      'la visita',
    ]
    const fast = msgs.map((m, i) =>
      m.role === 'user'
        ? {
            ...m,
            content: `Entiendo tu consulta sobre ${topics[(i - 1) / 2]}, con gusto te comparto la información completa`,
          }
        : m,
    )
    expect(detectAbuse(fast, last(fast))).toMatchObject({ reason: 'bot_detected', kind: 'loop' })
  })

  it('un humano que conversa rápido (12 idas y vueltas con ~40 s) no es bucle', () => {
    const msgs: AbuseMessage[] = []
    for (let i = 0; i < 12; i++) {
      msgs.push(ours(`Pregunta ${i}`, i * 70))
      msgs.push(user(`resp ${'abcdefghijkl'[i]}`, i * 70 + 40))
    }
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })

  it('lo que escribió una persona del equipo no cuenta como respuesta del asistente', () => {
    const menu = 'Gracias por escribirnos.\n1. Ventas\n2. Soporte\n3. Otro'
    const msgs = [user(menu, 0), { ...ours('Hola, soy Laura', 10), human: true }, user(menu, 12)]
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })
})
