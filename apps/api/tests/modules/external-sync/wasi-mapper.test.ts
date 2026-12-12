import { describe, expect, it } from 'vitest'
import { UpstreamError } from '../../../src/integrations/http'
import type { WasiSyncConfig } from '../../../src/modules/external-sync/config'
import { describeSyncError } from '../../../src/modules/external-sync/errors'
import { normalizeCity, toWasiInput } from '../../../src/modules/external-sync/wasi-mapper'
import type { PcpRow } from '../../../src/modules/public/service'

const row = (over: Partial<PcpRow> = {}): PcpRow => ({
  id: '7b1d7f6e-3a52-4c11-9d2e-0f6a1b2c3d4e',
  tenantId: '1b1d7f6e-3a52-4c11-9d2e-0f6a1b2c3d4e',
  tenantSlug: 'andina',
  propertyCode: 'AND-0007',
  title: 'Apartamento en Laureles',
  description: 'Luminoso',
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: true,
  isForRent: false,
  price: '450000000.00',
  rentPrice: null,
  adminFee: '350000.00',
  currency: 'COP',
  address: 'Calle 10 # 40-20',
  city: 'Medellín',
  state: 'Antioquia',
  country: 'Colombia',
  zone: 'Laureles',
  latitude: '6.24500000',
  longitude: '-75.59000000',
  bedrooms: 3,
  bathrooms: '2.0',
  parkingSpots: 1,
  storageRooms: 1,
  totalArea: '90.00',
  builtArea: '85.00',
  yearBuilt: 2015,
  stratum: 4,
  amenities: [],
  images: [],
  videos: [],
  isFeatured: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  locationPrecision: 'approximate',
  hasPublicImage: true,
  status: 'active',
  ...over,
})

const cfg = (over: Partial<WasiSyncConfig> = {}): WasiSyncConfig => ({
  api_url: 'https://api.wasi.co/v1',
  id_company: '1',
  defaults: { id_country: 1, id_region: 2, id_city: 3, id_currency: 4 },
  default_city: 'Medellin',
  ...over,
})

describe('toWasiInput', () => {
  it('mapea tipo, ciudad y precios; pin desplazado y sin dirección si es aproximada', () => {
    const r = toWasiInput(row(), true, cfg())
    if (!r.ok) throw new Error(r.error)
    expect(r.input).toMatchObject({
      id_property_type: 2,
      id_country: 1,
      id_region: 2,
      id_city: 3,
      id_currency: 4,
      for_sale: true,
      for_rent: false,
      sale_price: 450000000,
      maintenance_fee: 350000,
      reference: 'AND-0007',
    })
    expect(r.input.address).toBeUndefined()
    expect(r.input.latitude).toBeDefined()
    expect(Number(r.input.latitude)).not.toBeCloseTo(6.245, 3)
  })

  it('dirección solo con ubicación exacta; precios ocultos si la inmobiliaria los oculta', () => {
    const r = toWasiInput(row({ locationPrecision: 'exact' }), false, cfg())
    if (!r.ok) throw new Error(r.error)
    expect(r.input.address).toBe('Calle 10 # 40-20')
    expect(r.input.sale_price).toBeUndefined()
    expect(r.input.maintenance_fee).toBeUndefined()
  })

  it('arriendo: canon como rent_price; tipos y ciudades configurables', () => {
    const r = toWasiInput(
      row({
        operationType: 'rent',
        isForSale: false,
        isForRent: true,
        price: '2500000',
        city: 'Bello',
        propertyType: 'warehouse',
      }),
      true,
      cfg({ cities: { BELLO: { id_region: 2, id_city: 9 } }, property_types: { warehouse: 23 } }),
    )
    if (!r.ok) throw new Error(r.error)
    expect(r.input).toMatchObject({ rent_price: 2500000, id_city: 9, id_property_type: 23 })
    expect(r.input.sale_price).toBeUndefined()
  })

  it('sin país o sin ids para la ciudad → error claro (no se envía)', () => {
    expect(toWasiInput(row(), true, cfg({ defaults: { id_region: 2, id_city: 3 } }))).toEqual({
      ok: false,
      error: 'Falta el país de Wasi (id_country) en la configuración de Wasi',
    })
    const other = toWasiInput(row({ city: 'Cali' }), true, cfg())
    expect(other.ok).toBe(false)
    if (!other.ok) expect(other.error).toContain('«Cali»')
  })

  it('normaliza ciudades sin tildes ni mayúsculas', () => {
    expect(normalizeCity('  MEDELLÍN ')).toBe('medellin')
    expect(normalizeCity('Bogotá  D.C.')).toBe('bogota d.c.')
  })
})

describe('describeSyncError', () => {
  it('mensajes propios: nunca el cuerpo ni la URL del proveedor', () => {
    const raw = new UpstreamError('Wasi', 401, 'Wasi: token=abc inválido', { token: 'abc' })
    expect(describeSyncError('wasi', raw)).toEqual({
      message: 'Wasi rechazó las credenciales: revisa la configuración de la integración',
      retryable: false,
    })
    expect(
      describeSyncError('notion', { status: 400, code: 'validation_error' }).message,
    ).toContain('columnas')
    expect(describeSyncError('wasi', new UpstreamError('Wasi', 503, 'x')).retryable).toBe(true)
    expect(describeSyncError('notion', { code: 'notionhq_client_request_timeout' }).retryable).toBe(
      true,
    )
    expect(describeSyncError('wasi', new Error('raro')).message).toBe(
      'No se pudo sincronizar con Wasi',
    )
  })
})
