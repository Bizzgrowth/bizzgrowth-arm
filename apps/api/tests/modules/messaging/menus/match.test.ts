import { describe, expect, it } from 'vitest'
import { matchMenuReply, normalizeReply } from '../../../../src/modules/messaging/menus/match'

/* Parseo de la respuesta del cliente por QR (número, emoji, texto) sin falsos positivos. */

const OPTIONS = [
  { id: 'menu:schedule_visit', title: 'Agendar visita' },
  { id: 'menu:more_photos', title: 'Ver más fotos' },
  { id: 'menu:talk_to_advisor', title: 'Hablar con un asesor' },
]
const m = (text: string, numbers = true) => matchMenuReply(text, OPTIONS, { numbers })

describe('número escrito', () => {
  it.each([
    ['2', 1],
    ['2.', 1],
    ['2)', 1],
    [' 3 ', 2],
    ['la 2', 1],
    ['el 1', 0],
    ['opción 3', 2],
    ['Opcion 1', 0],
    ['#2', 1],
    ['la dos', 1],
    ['tres', 2],
    ['la primera', 0],
  ])('«%s» → opción %i', (text, index) => {
    expect(m(text)).toEqual({ index, via: 'number' })
  })

  it('un número fuera de rango no elige nada', () => {
    expect(m('4')).toBeNull()
    expect(m('0')).toBeNull()
  })

  it('sin permiso de número («2» tras otra pregunta) no elige', () => {
    expect(m('2', false)).toBeNull()
    expect(m('2️⃣', false)).toBeNull()
  })

  it('«2 habitaciones» o un precio no son una opción', () => {
    expect(m('2 habitaciones')).toBeNull()
    expect(m('200 millones')).toBeNull()
    expect(m('la 2 y la 3')).toBeNull()
  })
})

describe('emoji numérico', () => {
  it.each([
    ['1️⃣', 0],
    ['2️⃣', 1],
    ['3⃣', 2],
  ])('«%s» → opción %i', (text, index) => {
    expect(m(text)).toEqual({ index, via: 'emoji' })
  })
  it('🔟 con menos de 10 opciones no elige', () => {
    expect(m('🔟')).toBeNull()
  })
})

describe('texto de la opción', () => {
  it.each([
    ['Ver más fotos', 1],
    ['ver mas fotos', 1],
    ['VER MÁS FOTOS!!', 1],
    ['agendar visita por favor', 0],
    ['Quiero agendar visita', 0],
    ['sí, hablar con un asesor', 2],
  ])('«%s» → opción %i', (text, index) => {
    expect(m(text, false)).toEqual({ index, via: 'text' })
  })

  it('frases largas que solo mencionan la opción NO cuentan', () => {
    expect(m('quiero ver más fotos de la cocina y saber el precio')).toBeNull()
    expect(m('mañana puedo agendar visita a las 3 con mi esposa')).toBeNull()
    expect(m('no quiero hablar con un asesor todavía')).toBeNull()
  })

  it('texto vacío o sin opciones', () => {
    expect(m('')).toBeNull()
    expect(matchMenuReply('1', [], { numbers: true })).toBeNull()
  })

  it('dos opciones que coinciden = ambiguo, sigue como texto', () => {
    const opts = [
      { id: 'a', title: 'Ver' },
      { id: 'b', title: 'Ver fotos' },
    ]
    expect(matchMenuReply('ver fotos', opts, { numbers: true })).toEqual({ index: 1, via: 'text' })
    expect(matchMenuReply('quiero ver', opts, { numbers: true })).toEqual({ index: 0, via: 'text' })
  })
})

describe('normalizeReply', () => {
  it('quita tildes, mayúsculas, emojis y signos', () => {
    expect(normalizeReply('¡Ver MÁS fotos! 📷')).toBe('ver mas fotos')
  })
})
