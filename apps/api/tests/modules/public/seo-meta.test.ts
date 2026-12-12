import {
  type PublicProperty,
  type PublicPropertyPage,
  publicPropertySchema,
  publicSettingsSchema,
} from '@inmobiliaria/contracts'
import { describe, expect, it } from 'vitest'
import { listingName, propertyMeta, tenantMeta } from '../../../src/modules/public/seo-meta'
import type { TenantRow } from '../../../src/modules/public/service'

/*
 * título, descripción y JSON-LD de la ficha y del catálogo, desde los datos del inmueble:
 * válidos para schema.org/Google y sin datos privados (dirección y punto exacto solo con
 * ubicación exacta) ni inventados.
 */

const APP = 'https://arm.example.com'
const tenant = (over: Partial<TenantRow> = {}): TenantRow => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Bizzgrowth ARM',
  slug: 'arm-demo',
  logoUrl: null,
  contactPhone: '+573000000001',
  publicSettings: publicSettingsSchema.parse({
    show_prices: true,
    whatsapp_contact: '+573000000001',
  }),
  ...over,
})

const property = (over: Partial<PublicProperty> = {}): PublicProperty =>
  publicPropertySchema.parse({
    id: '11111111-1111-4111-8111-111111111111',
    propertyCode: null,
    title: 'Apartamento 406 · Ciudad Prueba',
    description: 'Apartamento 406 en Ciudad Prueba. Parqueadero y depósito.',
    propertyType: 'apartment',
    operationType: 'sale',
    isForSale: true,
    isForRent: false,
    price: 431290000,
    rentPrice: null,
    adminFee: null,
    currency: 'COP',
    city: 'Ciudad Prueba',
    state: 'Cundinamarca',
    zone: null,
    address: 'Calle 7 # 3A-2',
    latitude: 4.92,
    longitude: -74.02,
    locationPrecision: 'exact',
    bedrooms: 0,
    bathrooms: 0,
    parkingSpots: 1,
    storageRooms: 1,
    totalArea: 71,
    builtArea: null,
    stratum: null,
    amenities: [],
    images: ['/media/a/1.webp', '/media/a/2.webp', 'javascript:alert(1)'],
    videos: [],
    isFeatured: false,
    updatedAt: '2026-11-29T10:00:00.000Z',
    ...over,
  })

type Node = Record<string, unknown>
const nodes = (ld: Record<string, unknown> | null) => (ld?.['@graph'] ?? []) as Node[]
const ofType = (list: Node[], type: string) => list.find((n) => n['@type'] === type)
/** `itemOffered` de la oferta del anuncio (vacío si falta). */
const offeredOf = (ld: Record<string, unknown> | null): Node => {
  const offers = (ofType(nodes(ld), 'RealEstateListing')?.offers ?? {}) as Node
  return (offers.itemOffered ?? {}) as Node
}

describe('ficha (propertyMeta)', () => {
  it('título «tipo + número en venta en ciudad · área · precio | inmobiliaria»', () => {
    const m = propertyMeta(tenant(), property(), APP, '2026-11-23T03:38:45.000Z')
    // `formatCOP` separa «$» con un espacio de no separación (Intl): se compara normalizado.
    expect(m.title.replace(/\u00a0/g, ' ')).toBe(
      'Apartamento 406 en venta en Ciudad Prueba · 71 m² · $ 431.290.000 | Bizzgrowth ARM',
    )
    expect(listingName({ title: 'Apartamento 406 · Ciudad Prueba', city: 'ciudad prueba' })).toBe(
      'Apartamento 406',
    )
    expect(m.description.length).toBeGreaterThanOrEqual(120)
    expect(m.description.length).toBeLessThanOrEqual(160)
    expect(m.description).toContain('71 m²')
    expect(m.description.replace(/\u00a0/g, ' ')).toContain('$ 431.290.000')
    expect(m.description).toContain('por WhatsApp')
    // Las habitaciones y baños en 0 son «sin dato»: no se escriben.
    expect(m.description).not.toMatch(/0 habitaciones|0 baños/)
  })

  it('JSON-LD: RealEstateListing + Offer + Apartment, BreadcrumbList y la inmobiliaria', () => {
    const m = propertyMeta(tenant(), property(), APP, '2026-11-23T03:38:45.000Z')
    const graph = nodes(m.jsonLd)
    const listing = ofType(graph, 'RealEstateListing')
    const url = `${APP}/p/arm-demo/propiedades/11111111-1111-4111-8111-111111111111`
    expect(listing).toMatchObject({
      url,
      datePosted: '2026-11-23T03:38:45.000Z',
      dateModified: '2026-11-29T10:00:00.000Z',
      image: [`${APP}/media/a/1.webp`, `${APP}/media/a/2.webp`],
      offers: {
        '@type': 'Offer',
        price: 431290000,
        priceCurrency: 'COP',
        availability: 'https://schema.org/InStock',
        itemOffered: {
          '@type': 'Apartment',
          floorSize: { '@type': 'QuantitativeValue', value: 71, unitCode: 'MTK' },
          address: {
            streetAddress: 'Calle 7 # 3A-2',
            addressLocality: 'Ciudad Prueba',
            addressRegion: 'Cundinamarca',
            addressCountry: 'CO',
          },
          geo: { latitude: 4.92, longitude: -74.02 },
        },
      },
    })
    expect(JSON.stringify(listing)).not.toContain('javascript:')
    const offered = offeredOf(m.jsonLd)
    expect(offered.numberOfRooms).toBeUndefined()
    expect(ofType(graph, 'BreadcrumbList')).toMatchObject({
      itemListElement: [
        { position: 1, item: `${APP}/` },
        { position: 2, item: `${APP}/p/arm-demo` },
        { position: 3, item: url },
      ],
    })
    expect(ofType(graph, 'RealEstateAgent')).toMatchObject({ name: 'Bizzgrowth ARM' })
  })

  it('ubicación aproximada: sin dirección ni coordenadas en el JSON-LD', () => {
    const m = propertyMeta(
      tenant(),
      property({ locationPrecision: 'approximate', address: null, bedrooms: 3, bathrooms: 2.5 }),
      APP,
    )
    const offered = offeredOf(m.jsonLd)
    expect(offered.geo).toBeUndefined()
    expect(JSON.stringify(offered)).not.toContain('streetAddress')
    expect(offered).toMatchObject({ numberOfRooms: 3, numberOfBathroomsTotal: 3 })
    expect(m.description).toContain('3 habitaciones')
  })

  it('precios ocultos (SEC-11): ni en el título, ni en la descripción ni en la oferta', () => {
    const hidden = tenant({
      publicSettings: publicSettingsSchema.parse({ show_prices: false }),
    })
    const m = propertyMeta(hidden, property(), APP)
    expect(m.title).not.toContain('$')
    expect(m.description).not.toContain('$')
    const offer = ofType(nodes(m.jsonLd), 'RealEstateListing')?.offers as Node
    expect(offer.price).toBeUndefined()
    expect(offer.priceCurrency).toBeUndefined()
  })

  it('local comercial: Place con el área como PropertyValue (floorSize es de vivienda)', () => {
    const m = propertyMeta(
      tenant(),
      property({ propertyType: 'commercial', title: 'Local 3' }),
      APP,
    )
    const offered = offeredOf(m.jsonLd)
    expect(offered['@type']).toBe('Place')
    expect(offered.floorSize).toBeUndefined()
    expect(offered.additionalProperty).toMatchObject({ name: 'Área', value: 71, unitCode: 'MTK' })
  })
})

describe('catálogo (tenantMeta)', () => {
  it('título y descripción desde su inventario; ItemList y migas', () => {
    const item = property()
    const page: PublicPropertyPage = {
      items: [
        {
          ...item,
          coverThumbUrl: null,
          coverVariants: [],
          galleryThumbs: [],
        },
      ],
      total: 7,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      facets: {
        cities: ['Ciudad Prueba'],
        zones: [],
        strata: [],
        amenities: [],
        propertyTypes: ['apartment'],
      },
    }
    const m = tenantMeta(tenant(), APP, page)
    expect(m.title).toBe('Catálogo de Bizzgrowth ARM: apartamentos en venta en Ciudad Prueba')
    expect(m.description).toMatch(/^Catálogo de Bizzgrowth ARM: 7 apartamentos en venta/)
    const graph = nodes(m.jsonLd)
    expect(ofType(graph, 'ItemList')).toMatchObject({
      numberOfItems: 1,
      itemListElement: [{ position: 1, url: `${APP}/p/arm-demo/propiedades/${item.id}` }],
    })
    expect(ofType(graph, 'BreadcrumbList')).toBeTruthy()
  })
})
