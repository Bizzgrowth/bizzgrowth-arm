import { describe, expect, it } from 'vitest'
import { humanize, refNames } from '../../../src/modules/copilot/humanize'

/*
 * (P13) — red final de la API sobre el texto de la IA: sin referencias internas ni estados en
 * inglés. Los casos son salidas REALES de flash-lite en la campaña (corrida antes-).
 */

const names = refNames({
  properties: [
    { ref: 'P1', title: 'Apartamento 204 Torre Arrayanes' },
    { ref: 'P2', title: 'Apartamento 406 Reserva del Molino' },
    { ref: 'P4', title: 'Penthouse 501 Mirador de Chía' },
  ],
  leads: [
    { ref: 'L1', name: 'Jorge Pérez' },
    { ref: 'L2', name: 'Laura Martínez' },
  ],
  appointments: [{ ref: 'A1', when: '8/12/2026, 10:00 a. m.', lead: 'L2' }],
  escalations: [{ ref: 'E1', ticket: 'ESC-0007' }],
  team: [{ ref: 'U1', name: 'Laura Gómez' }],
  owners: [],
})

describe('humanize', () => {
  it.each([
    [
      '¿Te refieres al apartamento P1 (Torre Arrayanes) o al P2 (Reserva del Molino)?',
      '¿Te refieres al apartamento 204 Torre Arrayanes o al Apartamento 406 Reserva del Molino?',
    ],
    [
      '- Jorge Pérez (L1): negotiating.\n- Laura Martínez (L2): interested.',
      '- Jorge Pérez: Negociando.\n- Laura Martínez: Interesado.',
    ],
    ['El Penthouse 501 (P4) tiene 6 fotos en total.', 'El Penthouse 501 tiene 6 fotos en total.'],
    [
      'hay varios de 3 habitaciones (P1, P2)',
      'hay varios de 3 habitaciones (Apartamento 204 Torre Arrayanes, Apartamento 406 Reserva del Molino)',
    ],
    [
      'A1 · martes con U1 (scheduled); E1 sigue open',
      'la cita de Laura Martínez (8/12/2026, 10:00 a. m.) · martes con Laura Gómez (Agendada); la escalación ESC-0007 sigue Abierta',
    ],
  ])('%s', (raw, want) => {
    expect(humanize(raw, names)).toBe(want)
  })

  it('no toca URL, referencias desconocidas ni (para un cliente) palabras como «open house»', () => {
    const url = 'http://localhost:5180/p/new-open/propiedades/P1'
    expect(humanize(`Ficha: ${url}`, names)).toBe(`Ficha: ${url}`)
    expect(humanize('la torre P9 y el HZ-204', names)).toBe('la torre P9 y el HZ-204')
    expect(humanize('Te espero en el open house, L2', names, { statuses: false })).toBe(
      'Te espero en el open house, Laura Martínez',
    )
  })
})
