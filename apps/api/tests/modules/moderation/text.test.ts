import { describe, expect, it } from 'vitest'
import {
  findTerms,
  moderatePropertyText,
  normalizeForMatch,
  type PropertyTextInput,
  worstSeverity,
} from '../../../src/modules/moderation/text'

const base: PropertyTextInput = {
  title: 'Apartamento con balcón en El Poblado',
  description: 'Apartamento iluminado, cocina integral, dos baños y parqueadero cubierto.',
  amenities: ['Piscina', 'Gimnasio', 'Portería 24 h'],
  propertyType: 'apartment',
  operationType: 'sale',
  price: 450_000_000,
  currency: 'COP',
  totalArea: 85,
  builtArea: 80,
  bedrooms: 3,
  bathrooms: 2,
  yearBuilt: 2015,
}

const NOW = new Date('2026-11-08T12:00:00Z')
const codes = (p: Partial<PropertyTextInput>) =>
  moderatePropertyText({ ...base, ...p }, NOW).map((f) => `${f.severity}:${f.code}`)

describe('normalización', () => {
  it('quita tildes, cambia números por letras dentro de palabras y une letras separadas', () => {
    expect(normalizeForMatch('PÓRNO')).toBe('porno')
    expect(normalizeForMatch('p0rn0')).toBe('porno')
    expect(normalizeForMatch('p.o.r.n.o gratis')).toBe('porno gratis')
    expect(normalizeForMatch('p u t a')).toBe('puta')
    expect(normalizeForMatch('puuuuuta')).toBe('puta')
    // Los números sueltos no cambian (80 m2, 3 habitaciones).
    expect(normalizeForMatch('80 m2 y 3 alcobas')).toBe('80 m2 y 3 alcobas')
  })
})

describe('términos obscenos y sexuales', () => {
  it.each([
    'Video porno en la sala',
    'p0rn0 gratis',
    'P.O.R.N.O',
    'chicas prepago disponibles',
    'Servicios sexuales a domicilio',
    'Masajes eróticos en el apartamento',
    'XXX en vivo',
    'Escorts VIP',
    'p u t a s',
    'puuuuta',
    'p*ta barata',
    'hijueputa',
    'malparido el que no compre',
    'sigueme en 0nlyf4ns',
    'contenido para s3xy',
  ])('bloquea: %s', (text) => {
    expect(findTerms(text)[0]?.severity).toBe('block')
  })

  it.each([
    'Contador de energía prepago',
    'Edificio del siglo XXI, estilo del siglo XX',
    'Casa club con piscina y BBQ',
    'Parqueadero para vehículo grande, cálculo estructural al día',
    'Cerca de la computadora del conjunto y de la Universidad',
    'Apartamento en sexto piso con vista',
    'Oficina ideal para profesiones liberales',
    'Ambiente íntimo y acogedor, zona de ropas',
    'Cuarto útil de 3x4, 1er piso, 2 baños',
    'Patio con árbol de mango y huerta, cerca a la Vergara',
    'Concha acústica del parque y polvo de ladrillo en el patio',
    'Vista a los cerros orientales, sin distinción de origen',
  ])('no confunde texto inmobiliario normal: %s', (text) => {
    expect(findTerms(text)).toEqual([])
  })

  it('las palabras dudosas solo dejan una alerta (se publica igual)', () => {
    expect(findTerms('Se arrienda sin distinción de sexo')[0]?.severity).toBe('warning')
    expect(findTerms('qué chimba de vista')[0]?.severity).toBe('warning')
    expect(findTerms('No sea pendejo y compre')[0]?.severity).toBe('warning')
  })

  it('revisa título, descripción y amenidades', () => {
    const flags = moderatePropertyText(
      { ...base, title: 'Apartamento sexy', amenities: ['Piscina', 'Masajes eróticos'] },
      NOW,
    )
    expect(flags.filter((f) => f.code === 'obscene_text').map((f) => f.field)).toEqual([
      'title',
      'amenities',
    ])
    expect(worstSeverity(flags)).toBe('block')
  })
})

describe('coherencia de los datos', () => {
  it('una propiedad normal no tiene hallazgos', () => {
    expect(codes({})).toEqual([])
    expect(
      codes({ operationType: 'rent', price: 0, rentPrice: 2_500_000, isForRent: true }),
    ).toEqual([])
  })

  it('precio en 0 o absurdo', () => {
    expect(codes({ price: 0 })).toContain('warning:price_zero')
    expect(codes({ price: 1_000 })).toContain('warning:price_too_low')
    expect(codes({ price: 9_000_000_000_000 })).toContain('warning:price_too_high')
    expect(codes({ operationType: 'rent', price: 0, rentPrice: 5_000 })).toContain(
      'warning:rent_too_low',
    )
    // Motivo en lenguaje simple y qué hacer (caso real: precio 450).
    const [low] = moderatePropertyText({ ...base, price: 450 }, NOW)
    expect(low?.message).toBe(
      'El precio de venta parece muy bajo (450). Si es un error, corrígelo.',
    )
    // En dólares los límites se escalan.
    expect(codes({ price: 150_000, currency: 'USD' })).toEqual([])
  })

  it('áreas imposibles', () => {
    expect(codes({ builtArea: 4, totalArea: 4 })).toContain('warning:area_too_small')
    expect(codes({ builtArea: 20, totalArea: 20, bedrooms: 5 })).toContain(
      'warning:area_per_bedroom',
    )
    expect(codes({ builtArea: 900, totalArea: 100 })).toContain('warning:built_exceeds_total')
    expect(codes({ builtArea: 12_000, totalArea: 12_000 })).toContain('warning:area_too_large')
  })

  it('tipo contradictorio con las características o el título', () => {
    expect(
      codes({ propertyType: 'land', title: 'Lote en Rionegro', bedrooms: 3, bathrooms: 2 }),
    ).toContain('warning:land_with_rooms')
    expect(codes({ title: 'Casa campestre con piscina' })).toContain('warning:title_type_mismatch')
    // Si el título nombra varios tipos no se adivina.
    expect(codes({ title: 'Apartamento en casa de tres pisos' })).not.toContain(
      'warning:title_type_mismatch',
    )
    expect(codes({ title: 'Apartamento con casa club' })).not.toContain(
      'warning:title_type_mismatch',
    )
  })

  it('año futuro y consejos de forma', () => {
    expect(codes({ yearBuilt: 2040 })).toContain('warning:year_future')
    expect(
      codes({ description: 'APARTAMENTO HERMOSO CON VISTA A LA CIUDAD Y EXCELENTE UBICACION' }),
    ).toContain('info:description_caps')
    expect(codes({ title: 'Apartamento barato!!!!!!' })).toContain('info:repeated_symbols')
  })

  it('ordena por gravedad', () => {
    const flags = moderatePropertyText({ ...base, title: 'Apartamento porno', price: 0 }, NOW)
    expect(flags[0]?.severity).toBe('block')
    expect(worstSeverity(flags)).toBe('block')
    expect(worstSeverity([])).toBeNull()
  })
})
