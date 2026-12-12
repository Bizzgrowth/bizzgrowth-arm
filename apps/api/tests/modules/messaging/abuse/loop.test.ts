import { describe, expect, it } from 'vitest'
import { type AbuseMessage, detectAbuse } from '../../../../src/modules/messaging/abuse/detectors'
import { machineSignal, repetitionShare } from '../../../../src/modules/messaging/abuse/loop'

/*
 * () — El bucle con un bot ajeno exige velocidad Y una señal de máquina. Un cliente
 * real que contesta a los ~4 s con preguntas distintas (A29) nunca se pausa; un bot sí.
 */

const T0 = new Date('2026-12-05T15:00:00Z').getTime()
const at = (s: number) => new Date(T0 + s * 1000)
const msg = (role: AbuseMessage['role'], content: string, s: number): AbuseMessage => ({
  role,
  content,
  createdAt: at(s),
  media: false,
  human: false,
})
const last = (msgs: AbuseMessage[]) => msgs[msgs.length - 1]?.createdAt ?? at(0)

/**
 * Conversación: nuestra respuesta (tarda `think` s en salir) y su mensaje `gap(i)` s después.
 * Devuelve los mensajes en orden.
 */
function chat(theirs: string[], gap: (i: number) => number, think = 8): AbuseMessage[] {
  const out: AbuseMessage[] = []
  let t = 0
  theirs.forEach((text, i) => {
    t += think
    out.push(msg('assistant', `Respuesta nuestra número ${i} con algo de detalle del inmueble`, t))
    t += gap(i)
    out.push(msg('user', text, t))
  })
  return out
}

/** A29 de la campaña 14 preguntas distintas contestadas a los ~4 s. */
const A29 = [
  'hola',
  'busco apto en chia',
  'de 3 habitaciones',
  'cual es el mas barato',
  'tiene balcon?',
  'y parqueadero?',
  'cuantos metros?',
  'y el 204?',
  'tiene gimnasio?',
  'cuanto vale?',
  'y el penthouse?',
  'tiene terraza?',
  'perfecto, quiero visitarlo',
  'el lunes en la mañana',
]

describe('bucle con un bot ajeno: hace falta una señal de máquina ', () => {
  it('A29: cliente real que contesta a los ~4 s (casi constantes) NO se pausa', () => {
    // Tiempos del banco espera 3,5 s de calma y escribe (3,9–4,5 s).
    const msgs = chat(A29, (i) => 3.9 + (i % 3) * 0.3)
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })

  it('cliente real con ráfagas (5–14 s, a veces 1–2 s) y «sí»/«ok» repetidos NO se pausa', () => {
    const texts = [...A29.slice(0, 8), 'si', 'ok', 'si', 'ok', 'si', 'dale gracias']
    const gaps = [6, 1.5, 9, 14, 5, 2, 11, 7, 1, 3, 5, 2, 8, 4]
    const msgs = chat(texts, (i) => gaps[i] ?? 5, 6)
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })

  it('una persona que escribe largo y rápido (≈ 8 caracteres/s) NO se pausa', () => {
    const texts = [
      'hola, vi el anuncio del apartamento en Chía',
      'cuánto cobran de administración en ese conjunto?',
      'y el parqueadero es cubierto o descubierto?',
      'tiene vista a las montañas o da a la calle?',
      'mi esposa pregunta si aceptan mascotas grandes',
      'a cuántas cuadras queda el colegio más cercano?',
      'se puede pagar con subsidio de caja de compensación?',
      'qué piso es y si tiene ascensor el edificio',
      'el gimnasio tiene costo adicional para los residentes?',
      'cuánto tiempo lleva construido el conjunto?',
      'y la entrega sería inmediata o hay que esperar?',
      'perfecto, me gustaría ir a verlo esta semana',
      'puede ser el jueves en la tarde después de las 3',
      'listo, a qué nombre dejo la visita registrada?',
    ]
    // ~40–55 caracteres a los 5–7 s (≈ 7–9 caracteres/s, el tope de alguien que escribe rápido).
    const msgs = chat(texts, (i) => 5.5 + (i % 3) * 0.7)
    expect(machineSignal(msgs.flatMap((_, i) => pairAt(msgs, i)))).toBeNull()
    expect(detectAbuse(msgs, last(msgs))).toBeNull()
  })

  it('bot que repite su plantilla (casi idéntica) → `loop` por repetición', () => {
    const texts = Array.from(
      { length: 12 },
      (_, i) =>
        `Gracias por su mensaje ${i}. Un asesor le responderá a la brevedad posible, quedamos atentos`,
    )
    const msgs = chat(texts, () => 5)
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({ reason: 'bot_detected' })
  })

  it('otra IA que contesta largo en ~4 s (escritura imposible) → `loop`', () => {
    // Textos distintos (nada se repite) de 70–90 caracteres a los 3,5–4,7 s: ≈ 17–25 caracteres/s.
    const texts = [
      'Entiendo perfectamente tu consulta sobre el inmueble y con gusto te comparto todo',
      'Claro que sí, permíteme explicarte con detalle cada una de las opciones disponibles',
      'Es una excelente pregunta, y para responderla bien necesito que me indiques tu zona',
      'Perfecto, tomo nota de tu presupuesto y reviso qué alternativas se ajustan mejor',
      'Me alegra que te interese, cuéntame cuántas personas vivirían en el apartamento',
      'Con mucho gusto agendamos, dime qué día de la semana te queda más cómodo visitar',
      'Por supuesto, la administración incluye vigilancia privada y zonas comunes amplias',
      'Excelente elección, ese conjunto tiene piscina climatizada y gimnasio dotado',
      'Gracias por la paciencia, ya verifiqué la disponibilidad para este fin de semana',
      'Te confirmo que el parqueadero es cubierto y cuenta con un depósito adicional',
      'Si prefieres, también puedo enviarte el plano detallado del inmueble por aquí',
      'Quedo atento a cualquier otra inquietud que tengas sobre el proceso de compra',
    ]
    const msgs = chat(texts, (i) => 3.5 + (i % 4) * 0.4)
    const d = detectAbuse(msgs, last(msgs))
    expect(d).toMatchObject({ reason: 'bot_detected', kind: 'loop' })
    expect(d?.detail).toMatch(/más rápido de lo que escribe una persona/)
  })

  it('metrónomo: textos distintos del mismo largo cada 6 s exactos → `loop`', () => {
    const texts = Array.from(
      { length: 12 },
      (_, i) => `consulta número ${String.fromCharCode(97 + i)} del sistema externo`,
    )
    const msgs = chat(texts, () => 6, 6)
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({ reason: 'bot_detected', kind: 'loop' })
  })

  it('ritmo extremo: 20 idas y vueltas con mediana ≤ 2 s → `loop`', () => {
    const texts = Array.from({ length: 20 }, (_, i) => `r${'abcdefghijklmnopqrst'[i]}`)
    const msgs = chat(texts, (i) => 1 + (i % 2) * 0.8, 3)
    expect(detectAbuse(msgs, last(msgs))).toMatchObject({ reason: 'bot_detected', kind: 'loop' })
  })

  it('repetición: «ok»/«sí» no cuentan; frases casi iguales sí', () => {
    expect(repetitionShare(['ok', 'ok', 'si', 'si'])).toBe(0)
    expect(repetitionShare(['tiene balcon?', 'tiene terraza?', 'tiene gimnasio?'])).toBe(0)
    expect(
      repetitionShare([
        'Su solicitud fue recibida, pronto le contactamos',
        'Su solicitud fue recibida. Pronto le contactamos!',
        'algo distinto por completo aquí',
      ]),
    ).toBeCloseTo(2 / 3)
  })
})

/** Par (gap, texto) del mensaje i si es del cliente tras uno nuestro. */
function pairAt(msgs: AbuseMessage[], i: number) {
  const prev = msgs[i - 1]
  const cur = msgs[i]
  if (!prev || !cur || prev.role !== 'assistant' || cur.role !== 'user') return []
  return [{ gap: (cur.createdAt.getTime() - prev.createdAt.getTime()) / 1000, text: cur.content }]
}
