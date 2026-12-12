import { autoMapColumns, IMPORT_FIELDS, type ImportEntity } from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { buildRows, fileDuplicates } from '../../../src/modules/imports/plan'
import {
  buildLeadRow,
  buildOwnerRow,
  buildPropertyRow,
} from '../../../src/modules/imports/rows-entities'
import { parseTable } from '../../../src/modules/imports/table'
import { buildTemplate } from '../../../src/modules/imports/templates'
import { parseBoolean, parseNumber } from '../../../src/modules/imports/values'

const mapOf = (entity: ImportEntity, headers: string[]) => autoMapColumns(entity, headers)

describe('números en formato colombiano', () => {
  it('dinero: punto de miles, coma decimal, signos y el formato de Excel en inglés', () => {
    expect(parseNumber('$ 350.000.000', true)).toBe(350_000_000)
    expect(parseNumber('350000000', true)).toBe(350_000_000)
    expect(parseNumber('1.250.000,50', true)).toBe(1_250_000.5)
    expect(parseNumber('1,250,000.50', true)).toBe(1_250_000.5)
    expect(parseNumber('2.500.000 COP', true)).toBe(2_500_000)
    expect(parseNumber('abc', true)).toBeNull()
  })

  it('decimales (coordenadas, áreas, baños): el punto NO es de miles', () => {
    expect(parseNumber('-75.567', false)).toBe(-75.567)
    expect(parseNumber('2,5', false)).toBe(2.5)
    expect(parseNumber('95 m2', false)).toBe(95)
  })

  it('Sí/No', () => {
    expect(parseBoolean('Sí')).toBe(true)
    expect(parseBoolean('x')).toBe(true)
    expect(parseBoolean('No')).toBe(false)
    expect(parseBoolean('quizás')).toBeNull()
  })
})

describe('fila de propiedad (mismo contrato que crear)', () => {
  const headers = [
    'Título',
    'Tipo',
    'Operación',
    'Precio',
    'Canon',
    'Ciudad',
    'Departamento',
    'Dirección',
    'Características',
    'Estado',
  ]
  const mapping = mapOf('properties', headers)

  it('mapea por sinónimos y convierte etiquetas en español', () => {
    const r = buildPropertyRow(mapping, 2, [
      'Apartamento en Laureles',
      'Apto',
      'Venta y arriendo',
      '$ 450.000.000',
      '2.800.000',
      'Medellín',
      'Antioquia',
      'Cra 70 # 1-2',
      'Piscina, Gimnasio, Terraza verde',
      'Activa',
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.input).toMatchObject({
      propertyType: 'apartment',
      operationType: 'sale',
      isForSale: true,
      isForRent: true,
      price: 450_000_000,
      rentPrice: 2_800_000,
      amenities: ['pool', 'gym', 'Terraza verde'],
      status: 'active',
      currency: 'COP',
      country: 'Colombia',
    })
    expect(r.data.key).toMatch(/^tac:/)
  })

  it('arriendo sin precio de venta: precio 0; venta sin precio → error en español', () => {
    const rent = buildPropertyRow(mapping, 3, [
      'Casa en arriendo',
      'Casa',
      'Arriendo',
      '',
      '3.500.000',
      'Cali',
      'Valle',
      '',
      '',
      '',
    ])
    expect(rent.ok && rent.data.input.price).toBe(0)
    const sale = buildPropertyRow(mapping, 4, ['Lote', 'Castillo', '', '', '', 'X', '', '', '', ''])
    expect(sale.ok).toBe(false)
    if (sale.ok) return
    const messages = sale.errors.map((e) => e.message).join(' | ')
    expect(messages).toContain('Tipo de inmueble: "Castillo" no es válido')
    expect(messages).toContain('Título:')
    expect(messages).toContain('Departamento: Es obligatorio')
    expect(messages).toContain('Precio de venta: ingresa el precio de venta')
    expect(sale.errors.every((e) => e.row === 4)).toBe(true)
  })

  it('Columna «Depósitos» (cuarto útil) junto a parqueaderos; sin ella, 0', () => {
    const cols = ['Título', 'Tipo', 'Precio', 'Ciudad', 'Departamento', 'Parqueaderos', 'Depósitos']
    const m = mapOf('properties', cols)
    expect(m.storageRooms).toBe(6)
    const row = [
      'Apartamento 302 Mirador del Parque',
      'Apto',
      '350000000',
      'Neiva',
      'Huila',
      '1',
      '1',
    ]
    const r = buildPropertyRow(m, 2, row)
    expect(r.ok && r.data.input).toMatchObject({ parkingSpots: 1, storageRooms: 1 })
    expect(r.ok && r.provided.has('storageRooms')).toBe(true)
    const without = buildPropertyRow(mapOf('properties', cols.slice(0, 6)), 3, row.slice(0, 6))
    expect(without.ok && without.data.input.storageRooms).toBe(0)
    expect(without.ok && without.provided.has('storageRooms')).toBe(false)
    const bad = buildPropertyRow(m, 4, [...row.slice(0, 6), '-1'])
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.errors.map((e) => e.field)).toContain('storageRooms')
  })

  it('«Cuarto útil» se reconoce; «Depósito de garantía» (dinero) NO cae en depósitos', () => {
    expect(mapOf('properties', ['Título', 'Cuarto útil']).storageRooms).toBe(1)
    expect(mapOf('properties', ['Título', 'Depósito de garantía']).storageRooms).toBeNull()
  })
})

describe('fila de propietario y de lead', () => {
  it('propietario: celular normalizado a E.164 y preferencias por etiqueta', () => {
    const mapping = mapOf('owners', ['Nombre', 'Teléfono', 'Correo', 'Preferencia de contacto'])
    const r = buildOwnerRow(mapping, 2, ['Ana Ríos', '300 123 4567', 'ANA@X.CO', 'Llamada, Correo'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.input).toMatchObject({
      phone: '+573001234567',
      email: 'ana@x.co',
      contactPreference: ['call', 'email'],
    })
  })

  it('lead: preferencias, etiquetas y asesor; teléfono inválido → error', () => {
    const mapping = mapOf('leads', [
      'Nombre',
      'Celular',
      'Presupuesto máximo',
      'Busca',
      'Zonas',
      'Etiquetas',
      'Asesor',
    ])
    const r = buildLeadRow(mapping, 2, [
      'Luis',
      '3157654321',
      '480.000.000',
      'Arriendo',
      'Laureles; Envigado',
      'feria, vip',
      'ASESOR@X.CO',
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.input.preferences).toEqual({
      budget_max: 480_000_000,
      operation_type: 'rent',
      zones: ['Laureles', 'Envigado'],
    })
    expect(r.data.input.tags).toEqual(['feria', 'vip'])
    expect(r.data.assignedToEmail).toBe('asesor@x.co')
    const bad = buildLeadRow(mapping, 3, ['Sin cel', '12', '', '', '', '', ''])
    expect(bad.ok).toBe(false)
  })

  it('duplicados dentro del archivo: se rechaza la segunda aparición', () => {
    const rows = [
      { row: 2, cells: ['Ana', '3001112233', 'a@x.co'] },
      { row: 3, cells: ['Ana bis', '+57 300 111 2233', ''] },
      { row: 4, cells: ['Otra', '3009998877', 'A@X.CO'] },
      { row: 5, cells: ['Nueva', '3005554433', ''] },
    ]
    const mapping = mapOf('leads', ['Nombre', 'Celular', 'Correo'])
    const dup = fileDuplicates('leads', buildRows('leads', mapping, rows))
    expect([...dup.keys()]).toEqual([3, 4])
    expect(dup.get(3)).toContain('fila 2')
  })
})

describe('plantillas', () => {
  it.each(['properties', 'owners', 'leads'] as const)(
    'la plantilla de %s se reconoce sola y su fila de ejemplo es válida',
    async (entity) => {
      for (const format of ['csv', 'xlsx'] as const) {
        const file = new Uint8Array(await buildTemplate(entity, format))
        const table = await parseTable(file, format)
        const mapping = autoMapColumns(entity, table.headers)
        for (const f of IMPORT_FIELDS[entity])
          expect(mapping[f.key], `${format} ${f.key}`).not.toBeNull()
        const [built] = buildRows(entity, mapping, table.rows)
        expect(built?.ok, JSON.stringify(built)).toBe(true)
      }
    },
  )
})
