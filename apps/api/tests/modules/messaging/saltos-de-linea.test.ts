import { describe, expect, it } from 'vitest'
import { stripInternalMarkers } from '../../../src/modules/assistant/internal-markers'
import { bodyWithIntro } from '../../../src/modules/messaging/menus/dedupe'
import { filterOutgoing } from '../../../src/modules/messaging/output-filter'
import { formatReplyText } from '../../../src/modules/messaging/reply-format'

/*
 * (dueño: «las respuestas no deben salir todo pegado») — Lo que sale al cliente conserva los
 * saltos de línea de la IA a su paso por la API: marcas internas, filtro de salida, formato de
 * WhatsApp y la pregunta del menú. Mismo camino que `filterAgentReply` y `menus/from-ai.ts`.
 */

const RESPUESTA = [
  'De 2 habitaciones tengo estos 👇',
  '',
  '1. *Apartamento 101 Torre Arrayanes* — $315.000.000 · 58 m²',
  '2. *Apartamento 305 Reserva del Molino* — $342.000.000 · 61 m²',
  '',
  'El 305 tiene balcón 🌿',
  '',
  '¿Cuál te muestro?',
].join('\n')

const salida = (text: string) => formatReplyText(filterOutgoing(stripInternalMarkers(text)).text)

describe('— saltos de línea hasta el cliente', () => {
  it('el filtro de salida y el formato no pegan párrafos ni listas', () => {
    const out = salida(RESPUESTA)
    expect(out).toBe(RESPUESTA)
    expect(out.split('\n\n')).toHaveLength(4)
  })

  it('un mensaje largo sin saltos sale partido en párrafos', () => {
    const pegado =
      'El 406 está en $425.000.000 y tiene 78 m² con dos parqueaderos. Es esquinero, con chimenea a gas y balcón amplio. El conjunto tiene piscina climatizada, BBQ y coworking. Queda en El Molino, Chía. ¿Lo vemos el sábado en la mañana?'
    const out = salida(pegado)
    expect(pegado.length).toBeGreaterThan(200)
    expect(out).toContain('\n')
  })

  it('la pregunta del menú se agrega en su propia línea y sin tocar el cuerpo', () => {
    const cuerpo = salida(RESPUESTA.replace('\n\n¿Cuál te muestro?', ''))
    const conMenu = bodyWithIntro(cuerpo, '¿Cuál te interesa?')
    expect(conMenu.startsWith(cuerpo)).toBe(true)
    expect(conMenu.endsWith('\n\n¿Cuál te interesa?')).toBe(true)
    // Si el texto ya cierra con su pregunta, el menú no suma la suya (una sola pregunta).
    expect(bodyWithIntro(salida(RESPUESTA), '¿Cuál te interesa?')).toBe(RESPUESTA)
  })
})
