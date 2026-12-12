import { describe, expect, it } from 'vitest'
import {
  detectDataRightsIntent,
  normalizeForIntent,
} from '../../../../src/modules/messaging/data-rights/intent'

/*
 * detección determinista de la revocatoria y de la solicitud de supresión (sin IA). Frases
 * con y sin tildes, mayúsculas y signos; y los falsos positivos que NO deben marcarse.
 */

describe('normalización', () => {
  it('minúsculas, sin tildes ni signos, "q" → "que"', () => {
    expect(normalizeForIntent('¡¡Bórrenme YA!!')).toBe('borrenme ya')
    expect(normalizeForIntent('No q me escriban.')).toBe('no que me escriban')
    expect(normalizeForIntent('  Elimínenme   de  su base… ')).toBe('eliminenme de su base')
  })
})

describe('supresión', () => {
  it.each([
    'Borren mis datos',
    'borren mis datos por favor',
    'Por favor eliminen todos mis datos',
    'quiero que supriman mi información',
    'Elimínenme de su base de datos',
    'eliminenme de la base de datos',
    'Sáquenme de la lista',
    'bórrenme',
    'Bórrenme por favor',
    'borren mi número de su base',
    'no quiero estar en su base de datos',
    'Sí, borren mis datos',
    'BORREN MIS DATOS!!!',
  ])('«%s» → supresión', (text) => {
    expect(detectDataRightsIntent(text)).toBe('suppression')
  })

  it('si pide revocar y borrar, gana la supresión', () => {
    expect(detectDataRightsIntent('No autorizo, borren mis datos')).toBe('suppression')
  })
})

describe('revocatoria', () => {
  it.each([
    'No autorizo',
    'no autorizo.',
    'Yo no autorizo',
    'No lo autorizo, gracias',
    'No autorizo el tratamiento de mis datos',
    'no autorizo que usen mis datos',
    'No doy mi autorización',
    'Revoco la autorización',
    'quiero retirar mi consentimiento',
    'No acepto el aviso de privacidad',
    'no acepto que traten mis datos',
    'No quiero que me escriban',
    'no quiero que me sigan escribiendo',
    'No me escriban más',
    'no me escriban mas, ya compré con otra inmobiliaria',
    'No me contacten nunca más',
    'no me manden más mensajes',
    'Dejen de escribirme',
    'dejen de enviarme mensajes por favor',
    'No quiero recibir más mensajes',
    'Quiero darme de baja',
    'STOP',
    'baja',
  ])('«%s» → revocatoria', (text) => {
    expect(detectDataRightsIntent(text)).toBe('revocation')
  })
})

describe('falsos positivos (no se marcan)', () => {
  it.each([
    'No autorizo la visita del martes',
    'no autorizo que entren sin mí al apartamento',
    '¿Qué pasa si no autorizo?',
    'y si no autorizo el tratamiento?',
    'No acepto esa oferta',
    'no acepto',
    'No me interesa',
    'no me interesa ese apartamento',
    'No me escriban por la mañana, mejor en la tarde',
    'no me escriban más tarde, estoy en una reunión',
    'No quiero que me llamen, prefiero por chat',
    'No me manden fotos de ese, mándenme del otro',
    'Borra la cita del jueves',
    'quiero eliminar la visita',
    'mi esposa me dijo que no le escriban a ella',
    'Hola, busco apartamento en Laureles',
    'Quiero dar de baja el precio, ¿se puede negociar?',
    '',
  ])('«%s» → nada', (text) => {
    expect(detectDataRightsIntent(text)).toBeNull()
  })
})
