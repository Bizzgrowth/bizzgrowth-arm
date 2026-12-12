import { describe, expect, it } from 'vitest'
import { splitText, TEXT_LIMIT } from '../../../src/integrations/meta-messaging'
import { normEcho, sameAsSent } from '../../../src/modules/messaging/own-echo'

/*
 * un eco es «propio» solo si es un envío COMPLETO de la plataforma (o coincide su id, ver
 * own-echo.int.test.ts); nunca por subcadena.
 */

const REPLY = 'Claro que sí. El apartamento 101 tiene 2 habitaciones y cuesta *280 millones*.'
const row = (content: string, extra: { media?: unknown; details?: unknown } = {}) => ({
  content,
  media: extra.media ?? null,
  details: extra.details ?? null,
})
const same = (echo: string, r: ReturnType<typeof row>, ch: 'whatsapp' | 'instagram' = 'whatsapp') =>
  sameAsSent(normEcho(echo), r, ch)

describe('sameAsSent ', () => {
  it('texto completo: igual aunque cambien espacios, mayúsculas o el formato de WhatsApp', () => {
    expect(same(REPLY, row(REPLY))).toBe(true)
    expect(
      same(
        '  claro que sí.  El apartamento 101 tiene 2 habitaciones\ny cuesta 280 MILLONES.',
        row(REPLY),
      ),
    ).toBe(true)
  })

  it('nunca por subcadena: «280 millones» del celular no es eco de la respuesta del asistente', () => {
    expect(same('280 millones', row(REPLY))).toBe(false)
    expect(same('Claro que sí.', row(REPLY))).toBe(false)
    expect(same('', row(REPLY))).toBe(false)
  })

  it('pie de foto: el eco trae el pie completo del archivo enviado', () => {
    const photo = row('[Foto enviada]', {
      media: { caption: '🏠 Apto 101\nVer ficha: https://x.co/p/1' },
    })
    expect(same('🏠 Apto 101 Ver ficha: https://x.co/p/1', photo)).toBe(true)
    expect(same('Apto 101', photo)).toBe(false)
    // Adjunto del panel: el pie es el contenido.
    expect(same('Te paso el plano', row('Te paso el plano'))).toBe(true)
  })

  it('Instagram/Messenger: cada trozo de un texto largo cuenta como envío completo', () => {
    const long = Array.from({ length: 40 }, (_, i) => `Frase número ${i} sobre el inmueble.`).join(
      ' ',
    )
    const parts = splitText(long, TEXT_LIMIT.instagram)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(same(p, row(long), 'instagram')).toBe(true)
    // En WhatsApp no se parte: un trozo no es un envío.
    expect(same(parts[0] ?? '', row(long), 'whatsapp')).toBe(false)
    // Un pedazo arbitrario tampoco.
    expect(same(long.slice(0, 30), row(long), 'instagram')).toBe(false)
  })

  it('menú numerado: el cuerpo guardado seguido de las opciones es el mismo envío', () => {
    const menu = row('¿Cuál te interesa?', {
      details: { menu: { kind: 'numbered', options: [{ id: 'a', title: 'Apto 101' }] } },
    })
    expect(same('¿Cuál te interesa?\n\n1. Apto 101\n2. Apto 202', menu)).toBe(true)
    expect(same('¿Cuál te interesa?', menu)).toBe(true)
    // Sin menú, empezar igual no basta.
    expect(same('¿Cuál te interesa? llámame', row('¿Cuál te interesa?'))).toBe(false)
  })
})
