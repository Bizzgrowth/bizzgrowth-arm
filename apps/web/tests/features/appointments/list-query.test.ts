import { describe, expect, it } from 'vitest'
import { toAppointmentApiQuery } from '../../../src/features/appointments/queries'
import { validateAppointmentSearch } from '../../../src/features/appointments/search'

const TODAY = '2026-11-17'
// Bogotá (UTC-5): el día empieza a las 05:00 UTC.
const START = '2026-11-17T05:00:00.000Z'

describe('lista de citas: próximas, anteriores o todas', () => {
  it('por defecto muestra las próximas, desde hoy y en orden ascendente', () => {
    const q = toAppointmentApiQuery({}, TODAY)
    expect(q).toMatchObject({ dateFrom: START, order: 'asc', sort: 'scheduledAt' })
    expect(q).not.toHaveProperty('dateTo')
  })

  it('anteriores: hasta hoy y la más reciente primero', () => {
    const q = toAppointmentApiQuery({ when: 'past' }, TODAY)
    expect(q).toMatchObject({ dateTo: START, order: 'desc' })
    expect(q).not.toHaveProperty('dateFrom')
  })

  it('todas: sin límites de fecha', () => {
    const q = toAppointmentApiQuery({ when: 'all' }, TODAY)
    expect(q).not.toHaveProperty('dateFrom')
    expect(q).not.toHaveProperty('dateTo')
    expect(q.order).toBe('asc')
  })

  it('un rango elegido a mano manda sobre `when`', () => {
    const q = toAppointmentApiQuery({ when: 'past', from: '2026-08-01', to: '2026-08-31' }, TODAY)
    expect(q.order).toBe('asc')
    expect(q.dateFrom).toBe('2026-08-01T05:00:00.000Z')
    expect(q.dateTo).toBe('2026-09-01T04:59:00.000Z')
  })

  it('la URL solo acepta past y all', () => {
    expect(validateAppointmentSearch({ when: 'past' }).when).toBe('past')
    expect(validateAppointmentSearch({ when: 'all' }).when).toBe('all')
    expect(validateAppointmentSearch({ when: 'upcoming' }).when).toBeUndefined()
    expect(validateAppointmentSearch({ when: 'x' }).when).toBeUndefined()
  })
})
