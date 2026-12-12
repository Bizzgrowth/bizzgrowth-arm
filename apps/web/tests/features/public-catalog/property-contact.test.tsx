import type { PublicProperty, PublicTenant } from '@inmobiliaria/contracts'
import { publicSettingsSchema } from '@inmobiliaria/contracts'
import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publicPropertyQuery, publicTenantQuery } from '@/features/public-catalog/api'
import { WHATSAPP_LABEL } from '@/features/public-catalog/contact-actions'
import { propertyWhatsappText } from '@/features/public-catalog/format'
import { PropertyDetailPage } from '@/features/public-catalog/property-detail-page'
import { portalItem } from '../../support/portal-item'
import { createTestQueryClient, renderWithRouter } from '../../support/utils'

/*
 * Contacto de la ficha pública SIN formularios: «Agendar visita por WhatsApp» (con el
 * mensaje del inmueble y la plantilla de Configuración › General) y «Llamar» si la inmobiliaria
 * publicó un teléfono de llamadas; si su contacto es solo teléfono, solo «Llamar». En escritorio
 * (tarjeta de la derecha) y en el celular (barra fija).
 */

// Sin red en las pruebas: la vista (P-1) no se registra.
vi.mock('@/features/public-catalog/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/public-catalog/api')>()),
  registerPublicView: vi.fn(),
}))

const TEMPLATE = 'Hola, quiero agendar una visita a {inmueble} ({codigo}): {enlace}'

function tenant(over: Partial<PublicTenant> = {}, settings: Record<string, unknown> = {}) {
  return {
    name: 'Andina Propiedades',
    slug: 'andina-propiedades',
    logoUrl: null,
    contactPhone: '+573001112233',
    contactChannel: 'whatsapp',
    ...over,
    publicSettings: publicSettingsSchema.parse({
      whatsapp_contact: '+573001112233',
      whatsapp_message: TEMPLATE,
      ...settings,
    }),
  } satisfies PublicTenant
}

function property(): PublicProperty {
  const {
    galleryThumbs: _g,
    coverThumbUrl: _c,
    coverVariants: _v,
    tenant: _t,
    ...rest
  } = portalItem()
  return { ...rest, description: 'Casa con jardín.', address: null, videos: [], media: [] }
}

function setWide(wide: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      matches: q.includes('min-width: 64rem') ? wide : false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

async function renderDetail(t: PublicTenant, wide: boolean) {
  setWide(wide)
  const p = property()
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(publicTenantQuery(t.slug).queryKey, t)
  queryClient.setQueryData(publicPropertyQuery(t.slug, p.id).queryKey, p)
  await renderWithRouter(<PropertyDetailPage slug={t.slug} id={p.id} />, { queryClient })
  await screen.findByRole('heading', { level: 1 })
  return p
}

/** Contenedor del contacto: la tarjeta (escritorio) o la barra fija (celular). */
const contactRoot = (wide: boolean) =>
  wide
    ? screen.getByRole('complementary', { name: 'Contacto' })
    : (document.querySelector('[data-contact-bar]') as HTMLElement)

describe.each([
  ['escritorio', true],
  ['celular', false],
] as const)('ficha pública: contacto sin formularios · %s', (_label, wide) => {
  it('«Agendar visita por WhatsApp» con el mensaje del inmueble y «Llamar» si hay teléfono', async () => {
    const t = tenant({}, { contact_phone: '+576044445566' })
    const p = await renderDetail(t, wide)
    const root = contactRoot(wide)
    const wa = within(root).getByRole('link', { name: WHATSAPP_LABEL })
    const expected = propertyWhatsappText({ ...p, tenant: { slug: t.slug } }, TEMPLATE)
    expect(wa.getAttribute('href')).toBe(
      `https://wa.me/573001112233?text=${encodeURIComponent(expected)}`,
    )
    expect(expected).toContain(`${p.title} (${p.propertyCode})`)
    expect(wa.getAttribute('target')).toBe('_blank')
    expect(wa.getAttribute('rel')).toContain('noopener')
    expect(within(root).getByRole('link', { name: 'Llamar' }).getAttribute('href')).toBe(
      'tel:+576044445566',
    )
  })

  it('sin teléfono de llamadas: solo WhatsApp', async () => {
    await renderDetail(tenant(), wide)
    const root = contactRoot(wide)
    expect(within(root).getByRole('link', { name: WHATSAPP_LABEL })).toBeTruthy()
    expect(within(root).queryByRole('link', { name: 'Llamar' })).toBeNull()
  })

  it('contacto solo por teléfono: solo «Llamar», sin WhatsApp', async () => {
    const t = tenant(
      { contactPhone: '+576044445566', contactChannel: 'phone' },
      { whatsapp_contact: null, contact_phone: '+576044445566' },
    )
    await renderDetail(t, wide)
    const root = contactRoot(wide)
    expect(within(root).getByRole('link', { name: 'Llamar' }).getAttribute('href')).toBe(
      'tel:+576044445566',
    )
    expect(within(root).queryByRole('link', { name: /WhatsApp/ })).toBeNull()
  })

  it('ningún formulario: ni campos, ni casilla de datos, ni «Me interesa» / «Solicitar visita»', async () => {
    await renderDetail(tenant({}, { contact_phone: '+576044445566' }), wide)
    expect(document.querySelector('form, input, textarea')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Me interesa|Solicitar visita/ })).toBeNull()
    expect(screen.queryByText(/Quiero que me contacten/)).toBeNull()
  })
})
