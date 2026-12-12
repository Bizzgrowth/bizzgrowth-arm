import { describe, expect, it } from 'vitest'
import { propertyWhatsappText } from '@/features/public-catalog/format'

/*
 * El botón de WhatsApp de un inmueble lleva su nombre, código y el ENLACE de la ficha,
 * con la plantilla que eligió la inmobiliaria (o la de siempre), y nunca emojis (wa.me los daña).
 */
describe('mensaje del botón de WhatsApp de un inmueble', () => {
  const p = {
    id: '7706ee36-daf1-47b4-aa06-502f26ce636a',
    title: 'Apartamento 302 · Chía',
    propertyCode: 'HZ-302',
    tenant: { slug: 'horizonte' },
  }
  const url = () => `${window.location.origin}/p/horizonte/propiedades/${p.id}`

  it('la de siempre: saludo, inmueble (código) y enlace de la ficha en este dominio', () => {
    expect(propertyWhatsappText(p).split('\n')).toEqual([
      'Hola, me interesa este inmueble:',
      'Apartamento 302 · Chía (HZ-302)',
      url(),
    ])
  })

  it('sin código no deja paréntesis vacíos', () => {
    expect(propertyWhatsappText({ ...p, propertyCode: null }).split('\n')[1]).toBe(
      'Apartamento 302 · Chía',
    )
  })

  it('la plantilla de la inmobiliaria, con sus variables y sin emojis', () => {
    const t = propertyWhatsappText(
      p,
      '¡Hola Horizonte! 👋 Quiero visitar {inmueble} ({codigo}) 🏠\n\nLo vi aquí: {enlace}',
    )
    expect(t).toBe(
      `¡Hola Horizonte! Quiero visitar Apartamento 302 · Chía (HZ-302)\n\nLo vi aquí: ${url()}`,
    )
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u)
    expect(propertyWhatsappText(p, '   ')).toBe(propertyWhatsappText(p))
  })
})
