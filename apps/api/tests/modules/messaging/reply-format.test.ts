import { describe, expect, it } from 'vitest'
import { formatReplyText } from '../../../src/modules/messaging/reply-format'

describe('formatReplyText ', () => {
  it('separa párrafos pegados con una sola línea en blanco', () => {
    const out = formatReplyText('¡Hola Daniel!\nQué bueno verte por acá 🙌\nCuéntame qué buscas')
    expect(out).toBe('¡Hola Daniel!\n\nQué bueno verte por acá 🙌\n\nCuéntame qué buscas')
  })

  it('colapsa 3 o más saltos a dos y es idempotente', () => {
    const once = formatReplyText('Uno\n\n\n\nDos   \n\n\nTres')
    expect(once).toBe('Uno\n\nDos\n\nTres')
    expect(formatReplyText(once)).toBe(once)
  })

  it('lista de asistentes: ítems juntos y separada del texto que la rodea', () => {
    const input =
      'Perfecto, para la visita necesito los datos de quienes van:\n1) Andrés Pérez – CC 1234567\n2) Ana Gómez – CC 7654321\nMe los confirmas y te agendo'
    expect(formatReplyText(input)).toBe(
      'Perfecto, para la visita necesito los datos de quienes van:\n1) Andrés Pérez – CC 1234567\n2) Ana Gómez – CC 7654321\n\nMe los confirmas y te agendo',
    )
    const sinDosPuntos = 'Quedan así\n- Daniel\n- Ana\nListo'
    expect(formatReplyText(sinDosPuntos)).toBe('Quedan así\n\n- Daniel\n- Ana\n\nListo')
  })

  it('ficha con enlace: la línea con «:» queda pegada al enlace y la URL no se toca', () => {
    const url = 'https://inmobiliaria.example/p/horizonte/propiedades/14adbd23-f083.html?x=1.5&y=2'
    const input = `Te dejo la ficha completa:\n${url}\n¿Quieres que agendemos una visita?`
    expect(formatReplyText(input)).toBe(
      `Te dejo la ficha completa:\n${url}\n\n¿Quieres que agendemos una visita?`,
    )
  })

  it('ficha con datos en líneas de emoji: se mantienen juntas', () => {
    const input =
      '*Apartamento 101*\n💰 *Precio:* $350.000.000\n📍 Bosque Medina\n📐 85 m²\nTe interesa?'
    expect(formatReplyText(input)).toBe(
      '*Apartamento 101*\n\n💰 *Precio:* $350.000.000\n📍 Bosque Medina\n📐 85 m²\n\nTe interesa?',
    )
  })

  it('confirmación de cita: párrafo largo se parte por oraciones sin romper negritas ni horas', () => {
    const input =
      'Listo Daniel, quedó agendada tu visita para el *viernes 18 de diciembre a las 10:00 a. m.* en el Apartamento 101. Te llegará un recordatorio un día antes para que confirmes tu asistencia. Si necesitas cambiar la hora me avisas por aquí y la movemos sin problema. Quedo atenta a lo que necesites.'
    const out = formatReplyText(input)
    const paragraphs = out.split('\n\n')
    expect(paragraphs.length).toBeGreaterThanOrEqual(2)
    expect(paragraphs.every((p) => p.length <= 260)).toBe(true)
    expect(out).toContain('*viernes 18 de diciembre a las 10:00 a. m.*')
    expect(out.replace(/\n\n/g, ' ')).toBe(input)
    expect(formatReplyText(out)).toBe(out)
  })

  it('no parte abreviaturas, decimales ni precios', () => {
    const input =
      'El apto. 301 en la Cra. 43A cuesta $1.250.000 al mes y mide 85.5 m². Está en el Sr. Bosque. Tiene parqueadero. Admite mascotas. Es muy tranquilo y cerca de todo lo que necesitas en el día.'
    const out = formatReplyText(input)
    expect(out).not.toMatch(/apto\.\n|Cra\.\n|Sr\.\n/)
    expect(out.replace(/\n\n/g, ' ')).toBe(input)
  })

  it('el texto citado se conserva como bloque', () => {
    expect(formatReplyText('Dijiste:\n> quiero verlo\n> el sábado\nEntonces el sábado')).toBe(
      'Dijiste:\n> quiero verlo\n> el sábado\n\nEntonces el sábado',
    )
  })

  it('un mensaje corto de una línea no cambia', () => {
    expect(formatReplyText('Dale! Sábado 4 pm te queda bien?')).toBe(
      'Dale! Sábado 4 pm te queda bien?',
    )
  })
})
