import { describe, expect, it } from 'vitest'
import {
  crossTypesFor,
  parseColombianAddress,
  parseVia,
  sameVia,
  type ViaRef,
  viaOrdinalLabel,
  viaValue,
} from '../src'

/*
 * analizador de direcciones colombianas. Casos reales de Bogotá, Medellín y Chía
 * (letras, bis, sur/este, rangos de placa, abreviaturas y separadores variados).
 */

interface Expected {
  main: string
  cross?: string | null
  distance?: number | null
  distanceEnd?: number | null
  city?: string | null
  state?: string | null
  complement?: string | null
}

const CASES: [string, Expected][] = [
  // Chía (el caso típico y variantes)
  [
    'Calle 7 #3A-2 a 3A-104',
    { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, distanceEnd: 104 },
  ],
  [
    'Calle 7 # 3A-2 a 3A-104, Chía',
    { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, distanceEnd: 104, city: 'Chía' },
  ],
  [
    'Calle 7 #3A-2 a 3A-104, Chía, Cundinamarca',
    { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, city: 'Chía', state: 'Cundinamarca' },
  ],
  ['Cl 7 No. 3A-02', { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, distanceEnd: null }],
  ['CALLE 7 N° 3A – 2', { main: 'Calle 7', cross: 'Carrera 3A', distance: 2 }],
  ['calle 7 nº3a-2/104', { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, distanceEnd: 104 }],
  [
    'Cll 7 # 3 A - 2 al 104',
    { main: 'Calle 7', cross: 'Carrera 3A', distance: 2, distanceEnd: 104 },
  ],
  [
    'Carrera 6 # 2-35 Chía Cundinamarca',
    { main: 'Carrera 6', cross: 'Calle 2', distance: 35, city: 'Chía', state: 'Cundinamarca' },
  ],
  [
    'Calle 7 Sur # 8-20, Chía',
    { main: 'Calle 7 Sur', cross: 'Carrera 8', distance: 20, city: 'Chía' },
  ],
  ['Carrera 3A Este # 4-15', { main: 'Carrera 3A Este', cross: 'Calle 4', distance: 15 }],
  [
    'Edificio Mirador del Parque, Calle 7 # 3A-2',
    {
      main: 'Calle 7',
      cross: 'Carrera 3A',
      distance: 2,
      complement: 'Edificio Mirador del Parque',
    },
  ],
  [
    'Calle 7 # 3A-2 Edificio Mirador del Parque, Chía',
    {
      main: 'Calle 7',
      cross: 'Carrera 3A',
      complement: 'Edificio Mirador del Parque',
      city: 'Chía',
    },
  ],
  [
    'Cra 4 # 7-48 Apto 301',
    { main: 'Carrera 4', cross: 'Calle 7', distance: 48, complement: 'Apto 301' },
  ],
  ['Variante Chía Calle 1 Sur # 4-30', { main: 'Calle 1 Sur', cross: 'Carrera 4', distance: 30 }],
  // Chía
  ['Carrera 9 # 11-58, Chía', { main: 'Carrera 9', cross: 'Calle 11', distance: 58, city: 'Chía' }],
  [
    'Calle 12 # 10-37 Chía, Cundinamarca',
    { main: 'Calle 12', cross: 'Carrera 10', distance: 37, city: 'Chía', state: 'Cundinamarca' },
  ],
  [
    'Av. Pradilla # 9-00, Chía',
    { main: 'Avenida Pradilla', cross: 'Calle 9', distance: 0, city: 'Chía' },
  ],
  [
    'Kr 1 Este # 2-48 Chía',
    { main: 'Carrera 1 Este', cross: 'Calle 2', distance: 48, city: 'Chía' },
  ],
  [
    'Calle 19 # 5A-31 Torre 2 Apto 504, Chía',
    {
      main: 'Calle 19',
      cross: 'Carrera 5A',
      distance: 31,
      complement: 'Torre 2 Apto 504',
      city: 'Chía',
    },
  ],
  // Bogotá
  [
    'Carrera 7 # 72-41, Bogotá D.C.',
    { main: 'Carrera 7', cross: 'Calle 72', distance: 41, city: 'Bogotá D.C.' },
  ],
  ['Calle 26 # 69-76', { main: 'Calle 26', cross: 'Carrera 69', distance: 76 }],
  ['AC 26 # 69-76', { main: 'Avenida Calle 26', cross: 'Carrera 69', distance: 76 }],
  ['Av. Calle 72 # 10-07', { main: 'Avenida Calle 72', cross: 'Carrera 10', distance: 7 }],
  ['AK 68 # 24-38', { main: 'Avenida Carrera 68', cross: 'Calle 24', distance: 38 }],
  [
    'Avenida Carrera 15 # 106-50 Of 402',
    { main: 'Avenida Carrera 15', cross: 'Calle 106', distance: 50, complement: 'Of 402' },
  ],
  ['Cl 26 Bis A Sur # 12-30', { main: 'Calle 26 Bis A Sur', cross: 'Carrera 12', distance: 30 }],
  ['Calle 45 # 12-30 Sur', { main: 'Calle 45 Sur', cross: 'Carrera 12', distance: 30 }],
  ['Carrera 10 # 15-20 Sur', { main: 'Carrera 10', cross: 'Calle 15 Sur', distance: 20 }],
  ['Diagonal 75B # 2A-80', { main: 'Diagonal 75B', cross: 'Carrera 2A', distance: 80 }],
  ['Dg 40A Bis # 18-15', { main: 'Diagonal 40A Bis', cross: 'Carrera 18', distance: 15 }],
  ['Transversal 39 # 72-10', { main: 'Transversal 39', cross: 'Calle 72', distance: 10 }],
  [
    'Tv. 93 # 51-98 Int 4',
    { main: 'Transversal 93', cross: 'Calle 51', distance: 98, complement: 'Int 4' },
  ],
  ['Kra 19 #120-30', { main: 'Carrera 19', cross: 'Calle 120', distance: 30 }],
  ['Calle 100 # 19A-30', { main: 'Calle 100', cross: 'Carrera 19A', distance: 30 }],
  [
    'Cra. 13 #93-40 piso 5',
    { main: 'Carrera 13', cross: 'Calle 93', distance: 40, complement: 'piso 5' },
  ],
  ['Autopista Norte # 128-50', { main: 'Autopista Norte', cross: 'Calle 128', distance: 50 }],
  ['Avenida Boyacá # 50-20', { main: 'Avenida Boyacá', cross: 'Calle 50', distance: 20 }],
  ['Calle 63 Bis # 5-20 Este', { main: 'Calle 63 Bis', cross: 'Carrera 5 Este', distance: 20 }],
  ['Cl. 145 No. 12-60', { main: 'Calle 145', cross: 'Carrera 12', distance: 60 }],
  [
    'Calle 26B # 4A-45 Bogotá',
    { main: 'Calle 26B', cross: 'Carrera 4A', distance: 45, city: 'Bogotá' },
  ],
  ['Carrera 68D # 25B-86', { main: 'Carrera 68D', cross: 'Calle 25B', distance: 86 }],
  [
    'Calle 8 Sur # 30-25 y 30-31',
    { main: 'Calle 8 Sur', cross: 'Carrera 30', distance: 25, distanceEnd: 31 },
  ],
  // Medellín
  ['Cra. 70 #44-21', { main: 'Carrera 70', cross: 'Calle 44', distance: 21 }],
  [
    'Calle 50 # 46-36, Medellín, Antioquia',
    { main: 'Calle 50', cross: 'Carrera 46', distance: 36, city: 'Medellín', state: 'Antioquia' },
  ],
  ['Carrera 43A # 1 Sur-100', { main: 'Carrera 43A', cross: 'Calle 1 Sur', distance: 100 }],
  ['Cr 80 # 32EE-50', { main: 'Carrera 80', cross: 'Calle 32EE', distance: 50 }],
  ['Calle 10 Sur # 50-28', { main: 'Calle 10 Sur', cross: 'Carrera 50', distance: 28 }],
  ['Circular 1 # 70-01', { main: 'Circular 1', cross: 'Calle 70', distance: 1 }],
  ['Calle 34AA # 65-12', { main: 'Calle 34AA', cross: 'Carrera 65', distance: 12 }],
  [
    'Cq 73 # 39-28 Laureles',
    { main: 'Circular 73', cross: 'Calle 39', distance: 28, city: 'Laureles' },
  ],
  ['Av. El Poblado # 5-30', { main: 'Avenida El Poblado', cross: 'Calle 5', distance: 30 }],
  [
    'Carrera 48 No 10-45 Local 101',
    { main: 'Carrera 48', cross: 'Calle 10', distance: 45, complement: 'Local 101' },
  ],
  ['Calle 7 3A-2', { main: 'Calle 7', cross: 'Carrera 3A', distance: 2 }],
  ['Cl 9 # 5 Bis-12', { main: 'Calle 9', cross: 'Carrera 5 Bis', distance: 12 }],
  ['Cl 9 # 5Bis A-12', { main: 'Calle 9', cross: 'Carrera 5 Bis A', distance: 12 }],
  ['Calle 9 # 5', { main: 'Calle 9', cross: 'Carrera 5', distance: null }],
]

describe('parseColombianAddress: casos reales', () => {
  it.each(CASES)('%s', (text, e) => {
    const a = parseColombianAddress(text)
    expect(a, text).not.toBeNull()
    if (!a) return
    expect(a.main.label).toBe(e.main)
    if (e.cross !== undefined) expect(a.cross?.label ?? null).toBe(e.cross)
    if (e.distance !== undefined) expect(a.distance).toBe(e.distance)
    if (e.distanceEnd !== undefined) expect(a.distanceEnd).toBe(e.distanceEnd)
    if (e.city !== undefined) expect(a.city).toBe(e.city)
    if (e.state !== undefined) expect(a.state).toBe(e.state)
    if (e.complement !== undefined) expect(a.complement).toBe(e.complement)
  })

  it('tiene al menos 40 casos', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40)
  })
})

describe('parseColombianAddress: estructura', () => {
  it('el caso de Chía: normalizado, tramo original y tipos posibles del cruce', () => {
    const a = parseColombianAddress('Calle 7 #3A-2 a 3A-104, Chía')
    expect(a).toMatchObject({
      normalized: 'Calle 7 # 3A-2 a 3A-104',
      raw: 'Calle 7 #3A-2 a 3A-104',
      main: { type: 'calle', number: 7, letter: null, bis: false, quadrant: null },
      cross: { type: 'carrera', number: 3, letter: 'A', types: ['carrera', 'transversal'] },
    })
  })

  it('bis con letra y cuadrante quedan separados', () => {
    const a = parseColombianAddress('Cl 26 Bis A Sur # 12-30')
    expect(a?.main).toMatchObject({
      number: 26,
      letter: null,
      bis: true,
      bisLetter: 'A',
      quadrant: 'sur',
    })
  })

  it('solo la vía (sin placa): cruce nulo', () => {
    const a = parseColombianAddress('Calle 7, Chía')
    expect(a).toMatchObject({ main: { label: 'Calle 7' }, cross: null, city: 'Chía' })
  })

  it('lo que no es una dirección devuelve null (se busca como lugar)', () => {
    for (const t of [
      'Edificio Mirador del Parque Chía',
      'Parque Lleras',
      'Centro Comercial Andino',
      'Chía',
      'Clínica del Country',
      'Avenida El Poblado',
      'Km 5 vía Chía',
      '',
    ]) {
      expect(parseColombianAddress(t), t).toBeNull()
    }
  })
})

describe('vías de OpenStreetMap', () => {
  const v = (s: string) => parseVia(s) as ViaRef
  it('lee los nombres como están en OSM', () => {
    expect(v('Calle 7')).toMatchObject({ type: 'calle', number: 7 })
    expect(v('Carrera 3A Este')).toMatchObject({ number: 3, letter: 'A', quadrant: 'este' })
    expect(v('Calle 8 Bis')).toMatchObject({ number: 8, bis: true })
    expect(v('Avenida Calle 26')).toMatchObject({ type: 'avenida_calle', number: 26 })
    expect(v('Avenida Pradilla')).toMatchObject({ type: 'avenida', number: null, name: 'Pradilla' })
    expect(parseVia('Vía Chía - Zipaquirá')).toBeNull()
    // Ordinales (Bogotá): "Carrera Séptima" = Carrera 7.
    expect(v('Carrera Séptima')).toMatchObject({ type: 'carrera', number: 7, name: null })
    expect(v('Avenida Carrera Séptima')).toMatchObject({ type: 'avenida_carrera', number: 7 })
    expect(v('Calle Primera Sur')).toMatchObject({ number: 1, quadrant: 'sur' })
    expect(sameVia(v('Carrera 7'), v('Carrera Séptima'))).toBe(true)
    expect(viaOrdinalLabel(v('Carrera 7'))).toBe('Carrera Séptima')
    expect(viaOrdinalLabel(v('Calle 1 Sur'))).toBe('Calle Primera Sur')
    expect(viaOrdinalLabel(v('Carrera 7A'))).toBeNull()
    expect(viaOrdinalLabel(v('Calle 26'))).toBeNull()
  })

  it('coincidencia tolerante con la forma y estricta con letra, bis y cuadrante', () => {
    const calle7 = v('Calle 7')
    expect(sameVia(calle7, v('Cl 7'))).toBe(true)
    expect(sameVia(calle7, v('Avenida Calle 7'))).toBe(true)
    expect(sameVia(calle7, v('Calle 7 Sur'))).toBe(false)
    expect(sameVia(calle7, v('Calle 7A'))).toBe(false)
    expect(sameVia(calle7, v('Carrera 7'))).toBe(false)
    expect(sameVia(calle7, v('Calle 70'))).toBe(false)
    expect(sameVia(v('Carrera 3A'), v('Carrera 3 A'))).toBe(true)
    expect(sameVia(v('Carrera 3A'), v('Carrera 3A Este'))).toBe(false)
    expect(sameVia(v('Carrera 3'), v('Carrera 3 Bis'))).toBe(false)
    expect(sameVia(v('Avenida 19'), v('Carrera 19'))).toBe(true)
    expect(sameVia(v('Calle 100 Norte'), v('Calle 100'))).toBe(true)
    expect(sameVia(v('Avenida Pradilla'), v('Avenida Pradilla'))).toBe(true)
  })

  it('orden de las vías (3 < 3 Bis < 3A < 3B < 4) y tipos que se cruzan', () => {
    const vals = ['Carrera 3', 'Carrera 3 Bis', 'Carrera 3A', 'Carrera 3B', 'Carrera 4'].map(
      (s) => viaValue(v(s)) ?? 0,
    )
    expect([...vals].sort((a, b) => a - b)).toEqual(vals)
    expect(crossTypesFor('calle')).toEqual(['carrera', 'transversal'])
    expect(crossTypesFor('transversal')).toEqual(['calle', 'diagonal'])
    expect(crossTypesFor('avenida')).toEqual(['calle', 'carrera'])
  })
})
