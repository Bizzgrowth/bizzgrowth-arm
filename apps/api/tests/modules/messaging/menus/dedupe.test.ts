import { describe, expect, it } from 'vitest'
import {
  bodyListsOptions,
  bodyWithIntro,
  endsWithQuestion,
  hasOwnQuestion,
} from '../../../../src/modules/messaging/menus/dedupe'

/*
 * El menú complementa: la API quita SOLO lo duplicado (la pregunta de
 * cierre del menú si el texto ya cierra con la suya; el menú numerado si el texto ya enumera esas
 * opciones). Textos de ejemplo de la campaña de pruebas.
 */

const P = (n: number, title: string) => ({ id: `menu:property:${n}`, title })
const OPTIONS = [
  P(1, 'Apartamento 101 Torre Arrayanes'),
  P(2, 'Apartamento 305 Reserva del Molino'),
]
const LISTADO = [
  'Con 2 habitaciones y hasta 350 millones tengo:',
  '',
  '1. *Apartamento 101 Torre Arrayanes* — $315.000.000 · 60 m²',
  '2. *Apartamento 305 Reserva del Molino* — $342.000.000 · 64 m²',
  '',
  '¿Cuál te llama la atención? Dime el número 😊',
].join('\n')

describe('pregunta de cierre', () => {
  it('el texto ya cierra con pregunta → sin la introducción del menú (sin doble pregunta)', () => {
    expect(endsWithQuestion(LISTADO)).toBe(true)
    expect(bodyWithIntro(LISTADO, '¿Cuál te interesa?')).toBe(LISTADO)
  })
  it('sin pregunta al final → el menú pone su introducción', () => {
    expect(bodyWithIntro('El 302 vale $310.000.000.', '¿Qué te gustaría hacer?')).toBe(
      'El 302 vale $310.000.000.\n\n¿Qué te gustaría hacer?',
    )
    expect(bodyWithIntro('', '¿Qué horario te sirve?')).toBe('¿Qué horario te sirve?')
  })
  it('un enlace al final no cuenta como cierre', () => {
    expect(endsWithQuestion('¿Te muestro más?\n\nhttps://app.test/p/horizonte')).toBe(true)
    expect(endsWithQuestion('¿Te gusta? Mira todo aquí.\n\nOtra línea')).toBe(false)
  })
})

describe('listado ya escrito', () => {
  it('reconoce las opciones en su orden (título completo o número + palabra)', () => {
    expect(bodyListsOptions(LISTADO, OPTIONS)).toBe(true)
    const corto = '1️⃣ Apto 101 Arrayanes — $315.000.000\n2️⃣ Apto 305 Molino — $342.000.000'
    expect(bodyListsOptions(corto, OPTIONS)).toBe(true)
  })
  it('otro orden, menos líneas o sin listado → se envía el menú numerado de siempre', () => {
    expect(bodyListsOptions(LISTADO, [...OPTIONS].reverse())).toBe(false)
    expect(bodyListsOptions('1. *Apartamento 101 Torre Arrayanes*', OPTIONS)).toBe(false)
    expect(bodyListsOptions('Te cuento del 101 y del 305.', OPTIONS)).toBe(false)
  })
})

describe('pregunta propia pendiente', () => {
  it('la pregunta de elegir del menú no bloquea el número suelto', () => {
    expect(hasOwnQuestion(LISTADO)).toBe(false)
    expect(hasOwnQuestion('¿Qué te gustaría hacer?')).toBe(false)
  })
  it('una pregunta de datos sí (auditoría 2: «3» a «¿cuántas habitaciones?»)', () => {
    expect(hasOwnQuestion('Este es el 302. ¿Cuántas habitaciones necesitas?')).toBe(true)
    expect(hasOwnQuestion('¿La vemos el sábado?')).toBe(true)
    expect(hasOwnQuestion('Sin preguntas.')).toBe(false)
  })
})
