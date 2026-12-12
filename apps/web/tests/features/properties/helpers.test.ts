import { describe, expect, it } from 'vitest'
import { formatThousands, parseThousands } from '@/components/shared/currency-input'
import { pageWindow } from '@/components/shared/pagination-bar'
import { formatPhone, splitPhone } from '@/components/shared/phone-input'
import { propertyCompleteness } from '../../../src/features/properties/completeness'
import { normalizeExtraction } from '../../../src/features/properties/extract'
import { formatCOP, formatCOPShort } from '../../../src/features/properties/format'
import { activeFilterCount, toPropertyApiQuery } from '../../../src/features/properties/search'
import { activityLines, diffViews } from '../../../src/features/properties/use-new-views-toast'

describe('formato de dinero (COP)', () => {
  it('separa miles con punto', () => {
    expect(formatThousands(450_000_000)).toBe('450.000.000')
    expect(parseThousands('$ 1.360.000.000')).toBe(1_360_000_000)
    expect(parseThousands('')).toBeNull()
    expect(formatCOP(2_300_000)).toMatch(/^\$ ?2\.300\.000$/)
    expect(formatCOPShort(780_000_000)).toBe('$780 M')
    expect(formatCOPShort(2_300_000)).toBe('$2,3 M')
  })
})

describe('teléfonos', () => {
  it('separa indicativo y número (O-1: +57 no cuenta en los 10 dígitos)', () => {
    expect(splitPhone('+573001234567')).toEqual({ code: '57', national: '3001234567' })
    expect(splitPhone('+15551234567')).toEqual({ code: '1', national: '5551234567' })
    expect(splitPhone('3001234567')).toEqual({ code: '57', national: '3001234567' })
    expect(formatPhone('+573001234567')).toBe('+57 300 123 4567')
  })
})

describe('completitud de la ficha', () => {
  it('exige título, precio, zona, 3 fotos y propietario', () => {
    const r = propertyCompleteness({
      title: 'Casa linda',
      price: 0,
      rentPrice: 2_000_000,
      operationType: 'rent',
      isForRent: true,
      zone: 'Laureles',
      images: ['a', 'b'],
      ownerId: null,
    })
    expect(r.percent).toBe(60)
    expect(r.missing).toEqual(['Mínimo 3 fotos', 'Propietario'])
  })
})

describe('extracción con IA', () => {
  it('acepta snake_case del servicio de IA y descarta valores inválidos', () => {
    expect(
      normalizeExtraction({
        title: 'Apto en Laureles',
        property_type: 'apartment',
        operation_type: 'rent',
        price: 0,
        rent_price: 2300000,
        admin_fee: null,
        parking_spots: 1,
        stratum: 9,
        amenities: ['pool', 'jacuzzi'],
        city: '',
      }),
    ).toEqual({
      title: 'Apto en Laureles',
      propertyType: 'apartment',
      operationType: 'rent',
      price: 0,
      rentPrice: 2_300_000,
      parkingSpots: 1,
      amenities: ['pool'],
    })
  })
})

describe('búsqueda y paginación', () => {
  it('traduce la URL a la query del contrato', () => {
    expect(toPropertyApiQuery({ op: 'rent', min: 1, beds: 2, sort: 'title' })).toMatchObject({
      page: 1,
      operationType: 'rent',
      priceMin: 1,
      bedroomsMin: 2,
      sort: 'title',
      order: 'asc',
    })
    expect(activeFilterCount({ q: 'x', view: 'table', city: 'Cali', featured: true })).toBe(2)
  })

  it('ventana de páginas con huecos', () => {
    expect(pageWindow(6, 20)).toEqual([1, 'gap', 5, 6, 7, 'gap', 20])
    expect(pageWindow(2, 4)).toEqual([1, 2, 3, 4])
  })
})

describe('P-1 / novedades de Propiedades', () => {
  it('suma solo los incrementos frente a la última visita, por fuente', () => {
    const r = diffViews(
      [
        { id: 'a', title: 'A', viewCount: 10, assistantShownCount: 0 },
        { id: 'b', title: 'B', viewCount: 3, assistantShownCount: 4 },
        { id: 'c', title: 'C', viewCount: 7, assistantShownCount: 9 },
      ],
      { a: 4, b: { v: 3, s: 1 } },
    )
    expect(r.portal).toEqual({ total: 6, changed: [{ title: 'A', delta: 6 }] })
    // `a` venía de la foto vieja (solo visitas): lo del asistente arranca desde hoy.
    expect(r.assistant).toEqual({ total: 3, changed: [{ title: 'B', delta: 3 }] })
  })

  it('líneas del aviso: «y N más» cuando hay más de dos inmuebles', () => {
    const lines = activityLines({
      portal: {
        total: 4,
        changed: [
          { title: 'A', delta: 2 },
          { title: 'B', delta: 1 },
          { title: 'C', delta: 1 },
        ],
      },
      assistant: { total: 0, changed: [] },
    })
    expect(lines).toEqual(['Portal: 4 visitas nuevas — “A” (+2), “B” (+1) y 1 más'])
  })
})
