import { describe, expect, it } from 'vitest'
import { undeliveredClientText } from '../../../src/modules/messaging/appointments/client-notice'
import { tidyNoticeText } from '../../../src/modules/messaging/notifier'

describe('texto de los avisos', () => {
  it('una hora «a. m.»/«p. m.» al final de la frase no deja doble punto', () => {
    expect(tidyNoticeText('confirmada para el lunes, 8:00 a. m.. ¡Te esperamos!')).toBe(
      'confirmada para el lunes, 8:00 a. m. ¡Te esperamos!',
    )
    expect(tidyNoticeText('a las 3:30 p. m..')).toBe('a las 3:30 p. m.')
    expect(tidyNoticeText('Fin... sin horas')).toBe('Fin... sin horas')
  })

  it('el aviso al equipo deja claro que el texto citado es para el cliente', () => {
    const t = undeliveredClientText(
      'Carlos',
      'está fuera del horario permitido para escribirle',
      '✅ Tu visita quedó confirmada. ¡Te esperamos!',
    )
    expect(t).toContain('*Mensaje para Carlos sin enviar*')
    expect(t).toContain('No salió porque está fuera del horario permitido')
    expect(t).toContain('(no es para el equipo)')
    expect(t.endsWith('✅ Tu visita quedó confirmada. ¡Te esperamos!')).toBe(true)
  })
})
