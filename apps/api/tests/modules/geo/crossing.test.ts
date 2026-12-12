import { describe, expect, it } from 'vitest'
import {
  bestCrossing,
  distToSegment,
  lineIntersection,
  localPlane,
  moveAlong,
  placaDirection,
  type StreetSegment,
} from '../../../src/modules/geo/crossing'
import { photonToStreet, pickArea } from '../../../src/modules/geo/photon-streets'
import type { PhotonFeature } from '../../../src/modules/geo/providers'

/*
 * geometría de la esquina (tramos aproximados por la caja de Photon) y elección del
 * municipio. Cuadrícula sintética de 100 m alrededor de (4.92, -74.02).
 */

const O = { lat: 4.92, lng: -74.02 }
const plane = localPlane(O)
/** Tramo entre dos puntos en metros (x = este, y = norte) desde el origen. */
function seg(x1: number, y1: number, x2: number, y2: number): StreetSegment {
  const a = plane.toLatLng({ x: x1, y: y1 })
  const b = plane.toLatLng({ x: x2, y: y2 })
  return {
    lat: (a.lat + b.lat) / 2,
    lng: (a.lng + b.lng) / 2,
    extent: [
      Math.min(a.lng, b.lng),
      Math.min(a.lat, b.lat),
      Math.max(a.lng, b.lng),
      Math.max(a.lat, b.lat),
    ],
  }
}

describe('esquina entre dos vías', () => {
  it('calle este-oeste y carrera norte-sur que se tocan', () => {
    const c = bestCrossing([seg(-100, 0, 100, 0)], [seg(0, -100, 0, 100)], plane)
    expect(c?.point.x).toBeCloseTo(0, 0)
    expect(c?.point.y).toBeCloseTo(0, 0)
    expect(c?.cost).toBeLessThan(2)
  })

  it('tramos que no llegan a tocarse: prolonga las rectas hasta la esquina', () => {
    const c = bestCrossing([seg(-200, 0, -80, 0)], [seg(0, 60, 0, 160)], plane)
    expect(Math.hypot(c?.point.x ?? 99, c?.point.y ?? 99)).toBeLessThan(5)
    expect(c?.cost).toBeGreaterThan(50)
  })

  it('vía diagonal: la esquina cae sobre una de las diagonales de su caja', () => {
    // Una caja cuadrada no dice si la vía va SO→NE o NO→SE: las dos dan una esquina válida
    // sobre la vía que cruza (precisión "cruce aproximado").
    const c = bestCrossing([seg(-100, -100, 100, 100)], [seg(-100, 50, 100, 50)], plane)
    expect(c?.point.y).toBeCloseTo(50, 0)
    expect(Math.abs(c?.point.x ?? 0)).toBeCloseTo(50, 0)
    // Con una caja alargada no hay ambigüedad.
    const d = bestCrossing([seg(-100, -20, 100, 20)], [seg(50, -100, 50, 100)], plane)
    expect(d?.point.x).toBeCloseTo(50, 0)
    expect(d?.point.y).toBeCloseTo(10, 0)
  })

  it('rectas paralelas no se cortan; distancia a un segmento', () => {
    const a = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }
    expect(lineIntersection(a, { a: { x: 0, y: 10 }, b: { x: 100, y: 12 } })).toBeNull()
    expect(distToSegment({ x: 50, y: 30 }, a)).toBeCloseTo(30)
    expect(distToSegment({ x: 130, y: 40 }, a)).toBeCloseTo(50)
  })

  it('sentido de las placas: hacia las vías de número mayor', () => {
    // Calle por y=0; la Carrera 3A en x=0; Carrera 4 al oeste (x=-100) y Carrera 3 al este.
    const others = [
      { segment: seg(-100, -50, -100, 50), value: 4 },
      { segment: seg(100, -50, 100, 50), value: 3 },
    ]
    expect(placaDirection({ x: 0, y: 0 }, { x: 1, y: 0 }, 3.1, others, plane)).toBe(-1)
    expect(placaDirection({ x: 0, y: 0 }, { x: -1, y: 0 }, 3.1, others, plane)).toBe(1)
    expect(placaDirection({ x: 0, y: 0 }, { x: 1, y: 0 }, 3.1, [], plane)).toBe(0)
    expect(moveAlong({ x: 0, y: 0 }, { x: -1, y: 0 }, 53)).toEqual({ x: -53, y: 0 })
  })
})

describe('Photon: tramos y municipio', () => {
  it('convierte el extent de Photon [oeste, norte, este, sur] y descarta lo que no es vía', () => {
    const s = photonToStreet({
      geometry: { coordinates: [-74.02, 4.92] },
      properties: { type: 'street', name: 'Calle 7', extent: [-74.03, 4.93, -74.01, 4.91] },
    })
    expect(s).toMatchObject({
      name: 'Calle 7',
      via: { type: 'calle', number: 7 },
      extent: [-74.03, 4.91, -74.01, 4.93],
    })
    expect(
      photonToStreet({
        geometry: { coordinates: [-74, 4] },
        properties: { type: 'house', name: 'Calle 7' },
      }),
    ).toBeNull()
  })

  const f = (props: Record<string, unknown>, lng = -74.08, lat = 4.65): PhotonFeature => ({
    geometry: { coordinates: [lng, lat] },
    properties: { countrycode: 'CO', ...props },
  })

  it('Bogotá: nombre exacto ("Bogotá, Distrito Capital" vale) y no "Bogotá Cachivera"', () => {
    const area = pickArea(
      [
        f({
          osm_key: 'place',
          type: 'city',
          name: 'Bogotá',
          state: 'Bogotá, Distrito Capital',
          extent: [-74.22, 4.83, -74.01, 4.47],
        }),
        f(
          {
            osm_key: 'boundary',
            type: 'state',
            name: 'Bogotá, Distrito Capital',
            extent: [-74.45, 4.84, -73.99, 3.73],
          },
          -74.17,
          4.28,
        ),
        f(
          { osm_key: 'place', type: 'city', name: 'Bogotá Cachivera', state: 'Vaupés' },
          -70.05,
          0.86,
        ),
      ],
      'Bogotá D.C.',
      'Cundinamarca',
      ['co'],
    )
    expect(area).toMatchObject({ name: 'Bogotá', lat: 4.65, lng: -74.08 })
    expect(area?.bbox).toEqual([-74.23, 4.46, -74, 4.84])
  })

  it('homónimos: el departamento desempata; otro país no cuenta; sin extent → caja mínima', () => {
    const features = [
      f({ osm_key: 'place', type: 'city', name: 'La Unión', state: 'Nariño' }, -77.13, 1.6),
      f({ osm_key: 'place', type: 'city', name: 'La Unión', state: 'Antioquia' }, -75.36, 5.97),
      f({ osm_key: 'place', type: 'city', name: 'La Unión', countrycode: 'ES' }, -0.88, 37.62),
    ]
    expect(pickArea(features, 'La Union', 'Antioquia', ['co'])).toMatchObject({
      state: 'Antioquia',
      lng: -75.36,
    })
    expect(pickArea(features, 'La Unión', null, ['co'])?.state).toBe('Nariño')
    expect(pickArea(features, 'La Unión', 'Antioquia', ['co'])?.bbox).toEqual([
      -75.42, 5.91, -75.3, 6.03,
    ])
    expect(pickArea(features, 'Medellín', null, ['co'])).toBeNull()
  })
})
