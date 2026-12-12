import type { PortalListItem } from '@inmobiliaria/contracts'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { priceLines } from '@/features/public-catalog/format'
import { validateCatalogSearch } from '@/features/public-catalog/search'
import { PORTAL_PROPERTY_TYPES_COMPLETE } from '@/lib/property-types'
import { queryKeys } from '@/lib/query-keys'
import { PortalCard } from '../../../src/features/portal/portal-card'
import { PortalFooter, PortalHeader } from '../../../src/features/portal/portal-page'
import { resultsHeading } from '../../../src/features/portal/portal-results'
import {
  ActiveChips,
  countFilters,
  PortalToolbar,
} from '../../../src/features/portal/portal-toolbar'
import { portalTitle } from '../../../src/features/portal/seo'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

const base: PortalListItem = {
  id: '7a3e5c1d-2b4f-4e6a-8c9d-000000000001',
  propertyCode: 'PROP-1',
  title: 'Apartamento en Laureles',
  propertyType: 'apartment',
  operationType: 'sale',
  isForSale: true,
  isForRent: true,
  price: 400_000_000,
  rentPrice: 3_500_000,
  adminFee: 350_000,
  currency: 'COP',
  city: 'Medellín',
  state: 'Antioquia',
  zone: 'Laureles',
  latitude: null,
  longitude: null,
  locationPrecision: 'approximate',
  bedrooms: 3,
  bathrooms: 1,
  parkingSpots: 1,
  storageRooms: 1,
  reserved: false,
  totalArea: 90,
  builtArea: 80,
  stratum: 4,
  yearBuilt: null,
  amenities: [],
  images: ['/media/a.jpg'],
  isFeatured: true,
  updatedAt: new Date().toISOString(),
  coverThumbUrl: null,
  coverVariants: [],
  galleryThumbs: [],
  tenant: {
    name: 'Andina Propiedades',
    slug: 'andina-propiedades',
    logoUrl: null,
    contactPhone: '+573001112233',
    contactChannel: 'whatsapp',
    showPrices: true,
    whatsappMessage: null,
  },
}

describe('precios del portal', () => {
  it('venta y arriendo a la vez: ambos; precio por m² sobre el área construida', () => {
    const p = priceLines(base, true)
    expect(p.sale).toMatch(/400\.000\.000/)
    expect(p.rent).toMatch(/3\.500\.000/)
    expect(p.perM2).toMatch(/5\.000\.000\/m²/)
    expect(p.admin).toMatch(/350\.000/)
  })

  it('solo arriendo: canon sin precio de venta ni m²; precios ocultos por la inmobiliaria', () => {
    const rent = priceLines({ ...base, operationType: 'rent', isForSale: false, price: 0 }, true)
    expect(rent.sale).toBeNull()
    expect(rent.perM2).toBeNull()
    expect(rent.rent).toMatch(/3\.500\.000/)
    expect(priceLines(base, false)).toMatchObject({ hidden: true, sale: null, rent: null })
  })
})

describe('SEO con vocabulario inmobiliario', () => {
  it('título según operación, tipo y ciudad', () => {
    expect(
      portalTitle({ propertyType: 'apartment', operationType: 'sale', city: 'Medellín' }),
    ).toBe('Apartamentos en venta en Medellín · Bizzgrowth ARM')
    expect(
      portalTitle({ propertyType: 'house', operationType: 'rent', city: 'Barranquilla' }),
    ).toBe('Casas en arriendo en Barranquilla · Bizzgrowth ARM')
    // Sin filtros = el inicio (marca primero; portal nacional, sin ciudad fija).
    expect(portalTitle({})).toBe('Bizzgrowth ARM · Inmuebles en venta y arriendo en Colombia')
    expect(portalTitle({ city: 'Chía' })).toBe(
      'Inmuebles en venta y arriendo en Chía · Bizzgrowth ARM',
    )
  })
})

describe('tarjeta del portal: solo lo esencial', () => {
  it('foto, operación, precio y canon, tipo, barrio y ciudad, hab · baños · m²; enlaza a la ficha', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={base} priority />
      </ul>,
    )
    const card = (await screen.findAllByRole('listitem'))[0] as HTMLElement
    const c = within(card)
    expect(c.getByText(/400\.000\.000/)).toBeTruthy()
    expect(c.getByText(/o en arriendo .*3\.500\.000\/mes/)).toBeTruthy()
    expect(c.getByText('Venta y arriendo')).toBeTruthy()
    expect(c.getByText('Laureles, Medellín')).toBeTruthy()
    expect(c.getByText('3 hab.')).toBeTruthy()
    expect(c.getByText('1 baño')).toBeTruthy()
    expect(c.getByText('80 m²')).toBeTruthy()
    // Lo demás va en la ficha: ni estrato, ni administración, ni parqueaderos, ni inmobiliaria.
    expect(c.queryByText(/Estrato/)).toBeNull()
    expect(c.queryByText(/350\.000/)).toBeNull()
    expect(c.queryByText(/parq/)).toBeNull()
    expect(c.queryByText(/dep[oó]sito/)).toBeNull()
    expect(c.queryByText(/Andina Propiedades/)).toBeNull()
    expect(c.queryByText(/\/m²/)).toBeNull()
    const link = c.getByRole('link', { name: /Apartamento en Laureles/ })
    expect(link.getAttribute('href')).toBe(`/p/andina-propiedades/propiedades/${base.id}`)
    const img = card.querySelector('img')
    expect(img?.getAttribute('loading')).toBe('eager')
    expect(img?.getAttribute('fetchpriority')).toBe('high')
  })

  it('precios ocultos por la inmobiliaria: "Precio a consultar"', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={{ ...base, tenant: { ...base.tenant, showPrices: false } }} />
      </ul>,
    )
    expect(await screen.findByText('Precio a consultar')).toBeTruthy()
    expect(screen.queryByText(/400\.000\.000/)).toBeNull()
  })

  it('vista Lista: WhatsApp directo con el mensaje del inmueble', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={base} layout="row" />
      </ul>,
    )
    const wa = await screen.findByRole('link', { name: /WhatsApp/ })
    expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/573001112233\?text=/)
  })
})

describe('contacto de la inmobiliaria', () => {
  it('sin WhatsApp: botón "Llamar" con enlace tel:', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard
          property={{
            ...base,
            tenant: { ...base.tenant, contactPhone: '+576044445566', contactChannel: 'phone' },
          }}
          layout="row"
        />
      </ul>,
    )
    const call = await screen.findByRole('link', { name: /Llamar/ })
    expect(call.getAttribute('href')).toBe('tel:+576044445566')
    expect(call.getAttribute('target')).toBeNull()
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull()
  })

  it('sin número: ningún botón de contacto', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard
          property={{
            ...base,
            tenant: { ...base.tenant, contactPhone: null, contactChannel: null },
          }}
          layout="row"
        />
      </ul>,
    )
    await screen.findAllByRole('listitem')
    expect(screen.queryByRole('link', { name: /WhatsApp|Llamar/ })).toBeNull()
  })
})

describe('barra de resultados', () => {
  it('encabezado con vocabulario inmobiliario', () => {
    expect(resultsHeading(24, {})).toBe('24 inmuebles')
    expect(resultsHeading(1, { propertyType: 'apartment', operationType: 'rent' })).toBe(
      '1 apartamento en arriendo',
    )
    expect(resultsHeading(3, { propertyType: 'house', operationType: 'sale', city: 'Cali' })).toBe(
      '3 casas en venta en Cali',
    )
  })

  it('incluye todos los tipos de contracts (Bodega incluida) en URL, encabezado y SEO', () => {
    expect(validateCatalogSearch({ propertyType: 'warehouse' })).toEqual({
      propertyType: 'warehouse',
    })
    expect(resultsHeading(2, { propertyType: 'warehouse', operationType: 'rent' })).toBe(
      '2 bodegas en arriendo',
    )
    expect(portalTitle({ propertyType: 'warehouse' })).toBe(
      'Bodegas en venta y arriendo en Colombia · Bizzgrowth ARM',
    )
    expect(PORTAL_PROPERTY_TYPES_COMPLETE).toBe(true)
  })

  it('cuenta filtros (sin búsqueda, orden ni vista) y quita cada ficha', async () => {
    const search = {
      q: 'piscina',
      operationType: 'rent',
      city: 'Medellín',
      bedroomsMin: 2,
      sort: 'recent',
      view: 'list',
    } as const
    // La operación cuenta (ahora también se elige en el panel de filtros).
    expect(countFilters(search)).toBe(3)
    const onChange = vi.fn()
    const onReset = vi.fn()
    await renderWithRouter(
      <section>
        <PortalToolbar
          search={search}
          facets={undefined}
          total={4}
          page={1}
          pageSize={24}
          onChange={onChange}
          onReset={onReset}
        />
        <ActiveChips search={search} onChange={onChange} onReset={onReset} />
      </section>,
    )
    expect(await screen.findByRole('button', { name: 'Filtros (3 activos)' })).toBeTruthy()
    const chips = screen.getByRole('list', { name: 'Filtros activos' })
    fireEvent.click(within(chips).getByRole('button', { name: /Medellín/ }))
    expect(onChange).toHaveBeenCalledWith({ city: undefined, zone: undefined })
    fireEvent.click(within(chips).getByRole('button', { name: /En arriendo/ }))
    expect(onChange).toHaveBeenCalledWith({ operationType: undefined })
    fireEvent.click(within(chips).getByRole('button', { name: 'Quitar todo' }))
    expect(onReset).toHaveBeenCalled()
    // La vista activa se ve (Lista): vuelve la vista Mapa.
    expect(screen.getByRole('button', { name: /Lista/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Mapa/ }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('portal sin nada del panel, planes ni registro', () => {
  it('cabecera y pie: sin panel, sin acceso de asesores, sin planes; con términos y privacidad', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(
      <>
        <PortalHeader />
        <PortalFooter />
      </>,
      { queryClient },
    )
    const header = await screen.findByRole('banner')
    expect(within(header).queryByRole('link', { name: /panel|ingresar|dashboard/i })).toBeNull()
    const footer = screen.getByRole('contentinfo')
    const hrefs = within(within(footer).getByRole('navigation', { name: 'Información legal' }))
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
    // El resto del pie solo enlaza a la solicitud para inmobiliarias.
    const others = within(footer)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href') ?? '')
      .filter((h) => !hrefs.includes(h))
    for (const h of others) {
      expect(h).toMatch(/^\/publica-con-nosotros$/)
    }
    expect(
      within(footer).getByRole('link', { name: '¿Eres inmobiliaria? Publica con nosotros' }),
    ).toBeTruthy()
    // Legales (los cuatro documentos; nunca /login ni /register).
    expect(hrefs).toEqual(['/terms', '/privacy', '/aviso-de-privacidad', '/transmision-de-datos'])
    // «Publica con nosotros» también en la cabecera (sin cuenta ni precios).
    expect(
      within(header).getByRole('link', { name: 'Publica con nosotros' }).getAttribute('href'),
    ).toBe('/publica-con-nosotros')
    const text = `${header.textContent} ${footer.textContent}`
    expect(text).not.toMatch(/plan|suscrip|registr|asesores|precio de/i)
  })
})
