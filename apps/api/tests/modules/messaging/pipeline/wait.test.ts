import { describe, expect, it } from 'vitest'
import {
  WINDOW_RECHECK_MS,
  type WindowInput,
  windowDelayMs,
} from '../../../../src/modules/messaging/pipeline/wait'

/*
 * Ventana antes de responder (pura): mínimo de silencio, máximo si el cliente sigue
 * escribiendo, tope desde el primer pendiente y adjuntos aún en proceso.
 */

const T0 = new Date('2026-11-29T15:00:00.000Z')
const at = (s: number) => new Date(T0.getTime() + s * 1000)
const window = { minSeconds: 5, maxSeconds: 8, capSeconds: 20 }

const delay = (o: Partial<WindowInput> & { now: Date }) =>
  windowDelayMs({ firstAt: T0, lastAt: T0, window, typingAt: null, inFlight: false, ...o })

describe('ventana antes de responder', () => {
  it('silencio: espera el mínimo tras el ÚLTIMO mensaje y responde a los 5 s', () => {
    expect(delay({ now: at(0) })).toBe(5000)
    expect(delay({ now: at(3) })).toBe(2000)
    expect(delay({ now: at(5) })).toBe(0)
    // Tres mensajes seguidos: cuenta desde el último.
    expect(delay({ now: at(5), lastAt: at(2) })).toBe(2000)
    expect(delay({ now: at(7), lastAt: at(2) })).toBe(0)
  })

  it('si el cliente sigue escribiendo, alarga hasta el máximo (8 s); si para, responde ya', () => {
    const typing = { lastAt: at(0), typingAt: at(4) }
    expect(delay({ now: at(5), ...typing })).toBe(WINDOW_RECHECK_MS)
    expect(delay({ now: at(7.5), ...typing })).toBe(500)
    expect(delay({ now: at(8), ...typing })).toBe(0)
    // Dejó de escribir (presencia borrada) o el «escribiendo» era de antes de su último mensaje.
    expect(delay({ now: at(6), lastAt: at(0), typingAt: null })).toBe(0)
    expect(delay({ now: at(6), lastAt: at(1), typingAt: at(0.5) })).toBe(0)
  })

  it('sin presencia (Meta, Instagram) manda el mínimo', () => {
    expect(delay({ now: at(5), typingAt: null })).toBe(0)
  })

  it('spam continuo: el tope de 20 s desde el PRIMER pendiente corta la espera', () => {
    // Llega un mensaje cada 2 s: el silencio nunca se cumple, pero a los 20 s se responde.
    expect(delay({ now: at(18), lastAt: at(18) })).toBe(2000)
    expect(delay({ now: at(19.9), lastAt: at(19.5) })).toBe(0)
    expect(delay({ now: at(20), lastAt: at(20) })).toBe(0)
    expect(delay({ now: at(19), lastAt: at(18), typingAt: at(18.5) })).toBe(1000)
  })

  it('adjunto en proceso: espera a que termine (revisa cada segundo), con el mismo tope', () => {
    expect(delay({ now: at(6), inFlight: true })).toBe(WINDOW_RECHECK_MS)
    expect(delay({ now: at(19.5), inFlight: true })).toBe(500)
    expect(delay({ now: at(20), inFlight: true })).toBe(0)
    // Listo: aplica la ventana de texto.
    expect(delay({ now: at(6), inFlight: false })).toBe(0)
  })
})
