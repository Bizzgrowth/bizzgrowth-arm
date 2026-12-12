import { type PublicTenant, publicSettingsSchema } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FeaturedSection } from '@/features/portal/portal-highlights'
import { PARTNER_DESCRIPTION, PORTAL_DESCRIPTION } from '@/features/portal/seo'
import { PublicLayout } from '@/features/public/public-layout'
import { DEFAULT_DESCRIPTION } from '@/features/public-catalog/catalog-hero'
import { CatalogNotFound } from '@/features/public-catalog/catalog-not-found'
import { displayPrice } from '@/features/public-catalog/format'
import { SAVED_DESCRIPTION } from '@/features/saved/seo'
import { queryKeys } from '@/lib/query-keys'
import { PortalFooter } from '../../../src/features/portal/portal-page'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient, renderWithRouter } from '../../support/utils'

/*
 * Los textos que ve el público suenan a portal listo para vender, no a explicación interna
 * ni a prototipo. Frases retiradas que no deben volver a aparecer.
 */
const INTERNAL =
  /seleccionados por|aliadas|directamente por|impulsado|verificad|al instante|catálogo público|publicados por inmobiliarias/i

const tenant = (overrides: Partial<PublicTenant> = {}): PublicTenant => ({
  name: 'Andina Propiedades',
  slug: 'andina-propiedades',
  logoUrl: null,
  contactPhone: '+573001112233',
  contactChannel: 'whatsapp',
  publicSettings: publicSettingsSchema.parse({}),
  ...overrides,
})

describe('textos públicos', () => {
  it('destacados de la portada: título y nota comerciales', async () => {
    await renderWithRouter(
      <FeaturedSection
        data={{
          totals: { all: 1, sale: 1, rent: 0 },
          cities: [],
          featured: [portalItem()],
          recent: [],
        }}
        pending={false}
        onSearchChange={() => {}}
      />,
    )
    const section = await screen.findByRole('region', { name: 'Inmuebles destacados' })
    expect(within(section).getByText('Una selección para empezar tu búsqueda.')).toBeTruthy()
    expect(section.textContent).not.toMatch(INTERNAL)
  })

  it('pie del portal sin explicar cómo funciona por dentro', async () => {
    await renderWithRouter(<PortalFooter />)
    const footer = await screen.findByRole('contentinfo')
    expect(footer.textContent).not.toMatch(INTERNAL)
    expect(footer.textContent).toMatch(/Precios y disponibilidad sujetos a cambios/)
  })

  it('SEO y textos por defecto sin frases internas', () => {
    for (const text of [
      PORTAL_DESCRIPTION,
      PARTNER_DESCRIPTION,
      SAVED_DESCRIPTION,
      DEFAULT_DESCRIPTION,
    ]) {
      expect(text).not.toMatch(INTERNAL)
    }
    // Descripción meta dentro de lo que muestran los buscadores.
    expect(PORTAL_DESCRIPTION.length).toBeLessThanOrEqual(160)
    expect(PARTNER_DESCRIPTION.length).toBeLessThanOrEqual(160)
  })

  it('precio oculto: el mismo "Precio a consultar" en collage, tarjeta y ficha', () => {
    expect(displayPrice(portalItem(), false).amount).toBe('Precio a consultar')
  })

  it('inmobiliaria inexistente: mensaje claro y salida a todos los inmuebles', async () => {
    await renderWithRouter(<CatalogNotFound kind="tenant" slug="no-existe" />)
    expect(await screen.findByRole('heading', { level: 1, name: 'No encontramos esta página' }))
    expect(screen.getByRole('link', { name: /Ver todos los inmuebles/ }).getAttribute('href')).toBe(
      '/',
    )
    expect(document.body.textContent).not.toMatch(INTERNAL)
  })

  it('inmueble no disponible: vuelve al catálogo de la inmobiliaria', async () => {
    await renderWithRouter(<CatalogNotFound kind="property" slug="andina-propiedades" />)
    const link = await screen.findByRole('link', { name: /Ver más inmuebles/ })
    expect(link.getAttribute('href')).toBe('/p/andina-propiedades')
  })

  it('catálogo con teléfono: "Escríbenos" abre WhatsApp; pie con enlace al portal', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.publicCatalog.tenant('andina-propiedades'), tenant())
    await renderWithRouter(
      <PublicLayout slug="andina-propiedades">
        <p>contenido</p>
      </PublicLayout>,
      { queryClient },
    )
    const nav = await screen.findByRole('navigation', { name: 'Catálogo' })
    expect(within(nav).getByRole('link', { name: 'Inmuebles' })).toBeTruthy()
    const contact = within(nav).getByRole('link', { name: /Escríbenos/ })
    expect(contact.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/573001112233/)
    const footer = screen.getByRole('contentinfo')
    expect(
      within(footer).getByRole('link', { name: 'Más inmuebles en Bizzgrowth ARM' }),
    ).toBeTruthy()
    expect(footer.textContent).not.toMatch(INTERNAL)
  })

  it('catálogo sin teléfono: ningún "Escríbenos" que no lleve a escribir', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(
      queryKeys.publicCatalog.tenant('andina-propiedades'),
      tenant({ contactPhone: null, contactChannel: null }),
    )
    await renderWithRouter(
      <PublicLayout slug="andina-propiedades">
        <p>contenido</p>
      </PublicLayout>,
      { queryClient },
    )
    const nav = await screen.findByRole('navigation', { name: 'Catálogo' })
    expect(within(nav).queryByRole('link', { name: /Escríbenos|Llámanos/ })).toBeNull()
    for (const a of within(nav).getAllByRole('link', { name: /inmuebles/i })) {
      // Una sola marca: «Inmuebles» lleva al listado del portal, no al catálogo.
      expect(a.getAttribute('href')).toBe('/#propiedades')
    }
  })
})
