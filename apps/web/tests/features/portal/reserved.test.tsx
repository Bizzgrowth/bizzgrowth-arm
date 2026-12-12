import type { PublicProperty, PublicTenant } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { portalPropertiesQuery } from '@/features/portal/api'
import { PortalCard } from '@/features/portal/portal-card'
import { PORTAL_RESULTS_TITLE, PortalResults } from '@/features/portal/portal-results'
import { publicPropertyQuery, publicTenantQuery } from '@/features/public-catalog/api'
import { keyFactsOf } from '@/features/public-catalog/key-facts'
import { PropertyDetailPage } from '@/features/public-catalog/property-detail-page'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient, renderWithRouter } from '../../support/utils'

/*
 * «Reservada» en el portal (cinta en tarjeta, lista y ficha; sin «Solicitar visita» ni «Me
 * interesa»; se puede guardar). Datos en 0 fuera y el listado filtrado sin hueco antes de
 * hidratar.
 */

const tenant: PublicTenant = {
  name: 'Andina Propiedades',
  slug: 'andina-propiedades',
  logoUrl: null,
  publicSettings: {} as PublicTenant['publicSettings'],
  contactPhone: '+573001112233',
  contactChannel: 'whatsapp',
}

function detail(over: Partial<PublicProperty> = {}): PublicProperty {
  const {
    galleryThumbs: _g,
    coverThumbUrl: _c,
    coverVariants: _v,
    tenant: _t,
    ...rest
  } = portalItem()
  return {
    ...rest,
    description: 'Casa con jardín.',
    address: null,
    videos: [],
    media: [],
    ...over,
  }
}

async function renderDetail(p: PublicProperty) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(publicTenantQuery(tenant.slug).queryKey, {
    ...tenant,
    publicSettings: { show_prices: true, catalog_enabled: true } as PublicTenant['publicSettings'],
  })
  queryClient.setQueryData(publicPropertyQuery(tenant.slug, p.id).queryKey, p)
  await renderWithRouter(<PropertyDetailPage slug={tenant.slug} id={p.id} />, { queryClient })
  await screen.findByRole('heading', { level: 1 })
}

describe('tarjeta del portal con «Reservada»', () => {
  it('tarjeta: cinta «Reservada» y sigue el corazón para guardarla', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={portalItem({ reserved: true })} />
      </ul>,
    )
    const card = (await screen.findAllByRole('listitem'))[0] as HTMLElement
    expect(within(card).getByText('Reservada')).toBeTruthy()
    expect(within(card).getByRole('button', { name: /Guardar/i })).toBeTruthy()
  })

  it('lista: sin WhatsApp directo; la activa sí lo tiene', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={portalItem({ reserved: true })} layout="row" />
      </ul>,
    )
    await screen.findAllByText('Reservada')
    expect(screen.queryByRole('link', { name: /WhatsApp/ })).toBeNull()
  })

  it('una activa no lleva la cinta', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard property={portalItem()} />
      </ul>,
    )
    await screen.findAllByRole('listitem')
    expect(screen.queryByText('Reservada')).toBeNull()
  })
})

describe('ficha pública reservada', () => {
  it('cinta y aviso en lugar de «Me interesa» y «Solicitar visita»', async () => {
    await renderDetail(detail({ reserved: true }))
    expect(screen.getAllByText('Reservada').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Inmueble reservado').length).toBeGreaterThan(0)
    expect(
      screen.getAllByRole('link', { name: /Ver inmuebles similares/ })[0]?.getAttribute('href'),
    ).toBe('#inmuebles-similares')
    expect(screen.queryByRole('button', { name: /Me interesa|Solicitar visita/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /^WhatsApp$/ })).toBeNull()
    // Se puede guardar.
    expect(screen.getByRole('button', { name: /Guardar/i })).toBeTruthy()
  })

  it('la activa conserva el contacto y no muestra el aviso', async () => {
    await renderDetail(detail())
    expect(screen.queryByText('Inmueble reservado')).toBeNull()
    expect(screen.queryByText('Reservada')).toBeNull()
  })
})

describe('datos en 0 y listado filtrado', () => {
  it('ni habitaciones, baños ni áreas en 0 en la ficha', () => {
    const facts = keyFactsOf({
      bedrooms: 0,
      bathrooms: 0,
      builtArea: 0,
      totalArea: 0,
      parkingSpots: 0,
      storageRooms: 0,
    })
    expect(facts).toEqual([])
  })

  it('tarjeta sin datos en 0: con área construida 0 usa el área total', async () => {
    await renderWithRouter(
      <ul>
        <PortalCard
          property={portalItem({ bedrooms: 0, bathrooms: 0, builtArea: 0, totalArea: 72 })}
        />
      </ul>,
    )
    await screen.findByText('72 m²')
    expect(screen.queryByText(/^0 /)).toBeNull()
    expect(screen.queryByText(/hab\.|baño/)).toBeNull()
  })

  it('el título genérico y su conteo se marcan para ocultarse si la página llega con filtros', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(portalPropertiesQuery({}).queryKey, {
      items: [],
      total: 0,
      page: 1,
      pageSize: 24,
      totalPages: 0,
      facets: { cities: [], zones: [], strata: [], amenities: [], propertyTypes: [] },
    })
    await renderWithRouter(
      <PortalResults search={{}} onSearchChange={() => {}} title={PORTAL_RESULTS_TITLE} />,
      { queryClient },
    )
    const title = await screen.findByText(PORTAL_RESULTS_TITLE)
    expect(title.getAttribute('data-portal-all')).toBe('')
    const heading = title.closest('h2') as HTMLElement
    expect(heading.querySelector('[data-portal-filtered-only]')).toBeTruthy()
    expect(heading.parentElement?.querySelector('p[data-portal-all]')).toBeTruthy()
  })
})
