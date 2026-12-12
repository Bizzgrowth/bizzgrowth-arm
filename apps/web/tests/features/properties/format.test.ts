import { afterEach, describe, expect, it } from 'vitest'
import { zonedParts } from '@/features/appointments/datetime'
import { APP_TIMEZONE, formatTime, setAppTimezone } from '../../../src/features/properties/format'

afterEach(() => setAppTimezone('America/Bogota'))

describe('zona horaria del tenant', () => {
  it('por defecto America/Bogota; la sesión la cambia y los formateadores la usan', () => {
    const iso = '2026-11-07T15:00:00.000Z'
    expect(APP_TIMEZONE).toBe('America/Bogota')
    expect(zonedParts(iso).time).toBe('10:00')
    setAppTimezone('Europe/Madrid')
    expect(APP_TIMEZONE).toBe('Europe/Madrid')
    expect(zonedParts(iso).time).toBe('16:00')
    expect(formatTime(iso)).toMatch(/4:00/)
  })

  it('ignora zonas inválidas o vacías', () => {
    setAppTimezone('Marte/Olympus')
    setAppTimezone(undefined)
    expect(APP_TIMEZONE).toBe('America/Bogota')
  })
})
