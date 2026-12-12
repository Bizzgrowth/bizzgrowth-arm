import { describe, expect, it } from 'vitest'
import { autoMapColumns } from '../src/import-fields'
import { PROPERTY_FIELDS } from '../src/import-fields-properties'
import { propertyCreateSchema, propertySchema, propertyUpdateSchema } from '../src/properties'
import { publicPropertySchema } from '../src/public-catalog'

/* cantidad de depósitos (cuarto útil, `storageRooms`; no es dinero). */

const base = {
  title: 'Apartamento 302 Mirador del Parque',
  propertyType: 'apartment',
  operationType: 'sale',
  price: 350_000_000,
  city: 'Neiva',
  state: 'Huila',
}

describe('storageRooms en los contratos de propiedades', () => {
  it('crear: 0 por defecto, entero de 0 a 100 (acepta texto numérico del formulario)', () => {
    expect(propertyCreateSchema.parse(base).storageRooms).toBe(0)
    expect(propertyCreateSchema.parse({ ...base, storageRooms: '1' }).storageRooms).toBe(1)
    for (const bad of [-1, 101, 1.5, 'uno']) {
      expect(
        propertyCreateSchema.safeParse({ ...base, storageRooms: bad }).success,
        String(bad),
      ).toBe(false)
    }
  })

  it('editar (parche): sin valor por defecto; solo cambia si se envía', () => {
    expect(propertyUpdateSchema.parse({ title: 'Otro título largo' })).not.toHaveProperty(
      'storageRooms',
    )
    expect(propertyUpdateSchema.parse({ storageRooms: 2 })).toEqual({ storageRooms: 2 })
    expect(propertyUpdateSchema.safeParse({ storageRooms: -1 }).success).toBe(false)
  })

  it('respuesta del panel: obligatoria y no negativa; la pública admite su ausencia (0)', () => {
    expect(propertySchema.shape.storageRooms.safeParse(1).success).toBe(true)
    expect(propertySchema.shape.storageRooms.safeParse(-1).success).toBe(false)
    expect(propertySchema.shape.storageRooms.safeParse(undefined).success).toBe(false)
    expect(publicPropertySchema.shape.storageRooms.parse(undefined)).toBe(0)
  })

  it('importación: columna «Depósitos» junto a «Parqueaderos»', () => {
    const keys = PROPERTY_FIELDS.map((f) => f.key)
    expect(keys.indexOf('storageRooms')).toBe(keys.indexOf('parkingSpots') + 1)
    const field = PROPERTY_FIELDS.find((f) => f.key === 'storageRooms')
    expect(field).toMatchObject({ label: 'Depósitos', kind: 'integer', required: false })
    expect(autoMapColumns('properties', ['Depósitos']).storageRooms).toBe(0)
    expect(autoMapColumns('properties', ['Cuartos útiles']).storageRooms).toBe(0)
    // "Depósito" de dinero (garantía) no es un cuarto útil.
    expect(autoMapColumns('properties', ['Depósito de garantía']).storageRooms).toBeNull()
  })
})
