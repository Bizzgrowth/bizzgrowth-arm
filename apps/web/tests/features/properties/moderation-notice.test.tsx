import type { PropertyListItem, PropertyMedia } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ModerationNotice } from '@/features/properties/components/moderation-notice'
import { PropertyCard } from '@/features/properties/components/property-card'
import { queryKeys } from '@/lib/query-keys'
import { properties } from '@/mocks/handlers/crm-seed'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Avisos de moderación en el panel de la inmobiliaria: la tarjeta y la ficha
 * muestran el motivo en lenguaje simple y qué hacer, sin "en revisión". Una foto con
 * contenido adulto de alta confianza deja la propiedad SIN PUBLICAR, con la foto señalada y qué
 * hacer («Quítala o reemplázala y se publicará sola»). Una ocultación manual de un archivo se
 * cuenta aparte (la propiedad sigue publicada).
 */

const PRICE_ALERT = {
  code: 'price_too_low',
  severity: 'warning' as const,
  field: 'price',
  message: 'El precio de venta parece muy bajo (450). Si es un error, corrígelo.',
  source: 'rules' as const,
}
const NONE = { reason: null, flags: [], moderatedAt: null, blockedMedia: [] }
const PHOTO = {
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  kind: 'image' as const,
  previewUrl: '/v1/properties/media/7c9e6679-7425-40de-944b-e07fc1f90ae7/preview',
}
const PROPERTY_ID = '5d6261ca-bcfc-51bf-b30a-006567f736ad'

function item(over: Partial<PropertyListItem>): PropertyListItem {
  const base = properties[0]
  if (!base) throw new Error('sin datos de ejemplo')
  const { description: _d, ...rest } = base
  return { ...rest, images: [], owner: null, galleryThumbs: [], assistantShownCount: 0, ...over }
}

/** Monta `ui` con las rutas de la ficha y del formulario (para los enlaces). */
async function renderIn(ui: ReactNode) {
  const root = createRootRoute({ component: () => ui })
  const detail = createRoute({
    getParentRoute: () => root,
    path: '/properties/$id',
    component: () => null,
  })
  const edit = createRoute({
    getParentRoute: () => root,
    path: '/properties/$id/edit',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([detail, edit]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  // La tarjeta trae su menú de acciones, que usa la sesión y las mutaciones.
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const renderCard = (p: PropertyListItem) => renderIn(<PropertyCard property={p} />)

describe('tarjeta de la propiedad', () => {
  it('con alerta: insignia y el motivo con qué hacer, sin decir que está en revisión', async () => {
    await renderCard(
      item({ price: 450, moderation: { ...NONE, status: 'approved', flags: [PRICE_ALERT] } }),
    )
    const card = await screen.findByRole('article')
    expect(within(card).getByText('Revisa un dato')).toBeTruthy()
    expect(within(card).getByText(PRICE_ALERT.message)).toBeTruthy()
    expect(within(card).queryByText(/revisión/i)).toBeNull()
  })

  it('oculta por la plataforma: lo dice con el motivo', async () => {
    await renderCard(
      item({
        moderation: {
          ...NONE,
          status: 'hidden',
          reason: 'Las fotos no son del inmueble',
          moderatedAt: '2026-11-22T12:00:00.000Z',
        },
      }),
    )
    const card = await screen.findByRole('article')
    expect(within(card).getByText('Oculta')).toBeTruthy()
    expect(
      within(card).getByText('Oculta por la plataforma: Las fotos no son del inmueble'),
    ).toBeTruthy()
  })

  it('sin alertas: nada extra', async () => {
    await renderCard(item({ moderation: { ...NONE, status: 'approved' } }))
    const card = await screen.findByRole('article')
    expect(within(card).queryByText(/Revisa|Oculta|No publicada/)).toBeNull()
  })

  it(' foto para adultos: «No publicada», el aviso con qué hacer y la foto señalada', async () => {
    await renderCard(item({ moderation: { ...NONE, status: 'blocked', blockedMedia: [PHOTO] } }))
    const card = await screen.findByRole('article')
    expect(within(card).getByText('No publicada')).toBeTruthy()
    expect(
      within(card).getByText(
        'No se publicó: una foto parece contenido para adultos. Quítala o reemplázala y se publicará sola.',
      ),
    ).toBeTruthy()
    const thumb = card.querySelector(`img[src$="${PHOTO.previewUrl}"]`)
    expect(thumb?.className).toMatch(/blur/)
  })
})

describe('ficha de la propiedad', () => {
  it('sin publicar por una foto para adultos → aviso, foto señalada y atajo a las fotos', async () => {
    const adult = {
      id: PHOTO.id,
      moderation: {
        status: 'rejected',
        reason: 'La foto parece contenido para adultos',
        previewUrl: PHOTO.previewUrl,
        blocksPublication: true,
      },
    } as PropertyMedia
    await renderIn(
      <ModerationNotice
        moderation={{ ...NONE, status: 'blocked', blockedMedia: [PHOTO] }}
        media={[adult]}
        propertyId={PROPERTY_ID}
      />,
    )
    const notice = await screen.findByRole('alert', { name: 'Propiedad sin publicar' })
    expect(
      within(notice).getByText('No se publicó: una foto parece contenido para adultos.'),
    ).toBeTruthy()
    expect(within(notice).getByText('Quítala o reemplázala y se publicará sola.')).toBeTruthy()
    expect(
      within(notice).getByText(/no sale en el portal ni la ofrece el Empleado IA/),
    ).toBeTruthy()
    expect(within(notice).getByRole('list', { name: 'Fotos o videos señalados' })).toBeTruthy()
    const link = within(notice).getByRole('link', { name: /Cambiar fotos/ })
    expect(link.getAttribute('href')).toBe(`/properties/${PROPERTY_ID}/edit#multimedia`)
    // La foto que bloquea no se cuenta otra vez como «ocultada por la plataforma».
    expect(screen.queryByRole('status', { name: 'Avisos del filtro automático' })).toBeNull()
  })

  it('en el formulario el atajo lleva al gestor de fotos de la misma página', async () => {
    await renderIn(
      <ModerationNotice
        context="form"
        moderation={{
          ...NONE,
          status: 'blocked',
          blockedMedia: [{ ...PHOTO, kind: 'video', previewUrl: null }],
        }}
      />,
    )
    const notice = await screen.findByRole('alert', { name: 'Propiedad sin publicar' })
    expect(
      within(notice).getByText('No se publicó: un video parece contenido para adultos.'),
    ).toBeTruthy()
    expect(within(notice).getByText('Quítalo o reemplázalo y se publicará sola.')).toBeTruthy()
    expect(
      within(notice)
        .getByRole('link', { name: /Ir a las fotos/ })
        .getAttribute('href'),
    ).toBe('#multimedia')
  })

  it('una foto ocultada a mano por la plataforma se cuenta aparte; el resto sigue publicado', () => {
    const hidden = {
      moderation: {
        status: 'rejected',
        reason: 'La plataforma la ocultó: no es del inmueble',
        previewUrl: '/v1/properties/media/x/preview',
        blocksPublication: false,
      },
    } as PropertyMedia
    render(<ModerationNotice moderation={{ ...NONE, status: 'approved' }} media={[hidden]} />)
    const notice = screen.getByRole('status', { name: 'Avisos del filtro automático' })
    expect(within(notice).getByText(/La plataforma ocultó 1 foto o video del portal/)).toBeTruthy()
    expect(within(notice).getByText(/El resto sigue publicado/)).toBeTruthy()
  })
})
