import { describe, expect, it } from 'vitest'
import {
  PHOTO_SWIPE,
  swipeAxis,
  swipeNeighbor,
  swipeOffset,
  swipeTarget,
} from '@/components/shared/photo-cycle/photo-swipe'

const base = { width: 300, active: 1, count: 4, neighborReady: true, velocity: 0 }

describe('deslizar la foto de una tarjeta', () => {
  it('decide el eje solo tras un umbral y con dominio horizontal claro', () => {
    expect(swipeAxis(4, 3)).toBe('pending')
    expect(swipeAxis(12, 4)).toBe('x')
    // Vertical (scroll de la página): el gesto no es de la tarjeta.
    expect(swipeAxis(6, 14)).toBe('y')
    expect(swipeAxis(-10, 10)).toBe('y')
  })

  it('vecinas sin dar la vuelta', () => {
    expect(swipeNeighbor(-20, 0, 3)).toBe(1)
    expect(swipeNeighbor(20, 0, 3)).toBeNull()
    expect(swipeNeighbor(-20, 2, 3)).toBeNull()
    expect(swipeNeighbor(20, 2, 3)).toBe(1)
  })

  it('sigue al dedo; con goma si no hay vecina lista', () => {
    expect(swipeOffset(-120, 300, true)).toBe(-120)
    expect(swipeOffset(-500, 300, true)).toBe(-300)
    expect(swipeOffset(-100, 300, false)).toBeCloseTo(-100 * PHOTO_SWIPE.edgeResistance)
  })

  it('confirma por distancia o por velocidad en la misma dirección', () => {
    expect(swipeTarget({ ...base, dx: -70 })).toBe(2)
    expect(swipeTarget({ ...base, dx: -30 })).toBe(1)
    expect(swipeTarget({ ...base, dx: -30, velocity: -0.6 })).toBe(2)
    // Rápido pero hacia el otro lado: no.
    expect(swipeTarget({ ...base, dx: -30, velocity: 0.6 })).toBe(1)
    expect(swipeTarget({ ...base, dx: 90 })).toBe(0)
  })

  it('nunca a una foto sin cargar ni fuera de rango', () => {
    expect(swipeTarget({ ...base, dx: -200, neighborReady: false })).toBe(1)
    expect(swipeTarget({ ...base, active: 3, dx: -200 })).toBe(3)
  })
})
