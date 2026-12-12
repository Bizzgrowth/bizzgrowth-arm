import type {
  ModerationMediaItem,
  ModerationPropertyDetail,
  ModerationPropertySummary,
  PlatformOverview,
} from '@inmobiliaria/contracts'
import type { QueryClient } from '@tanstack/react-query'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ModerationNotice } from '@/features/properties/components/moderation-notice'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { ModerationPage } from '../../../src/features/platform/components/moderation-page'
import { validateModerationSearch } from '../../../src/features/platform/search'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Moderación POSTERIOR en la web: alertas sin revisar en la consola (propiedades y
 * multimedia), marcar revisada, ocultar con motivo obligatorio, volver a mostrar, vistas previas
 * difuminadas hasta mostrarlas y avisos del panel de la inmobiliaria (nada "en revisión").
 */

const NOW = '2026-11-08T12:00:00.000Z'
const PROP_ID = '44444444-4444-4444-8444-444444444444'
const MEDIA_ID = '55555555-5555-4555-8555-555555555555'
const TENANT = {
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Altos del Poblado',
  slug: 'altos-del-poblado',
}

const summary: ModerationPropertySummary = {
  id: PROP_ID,
  tenant: TENANT,
  propertyCode: 'PROP-00007',
  title: 'Apartamento con balcón en Laureles',
  propertyType: 'apartment',
  operationType: 'sale',
  price: 1000,
  rentPrice: null,
  currency: 'COP',
  city: 'Medellín',
  status: 'active',
  moderation: {
    status: 'approved',
    reason: null,
    flags: [
      {
        code: 'price_too_low',
        severity: 'warning',
        field: 'price',
        message: 'El precio de venta parece muy bajo (1.000). Si es un error, corrígelo.',
        source: 'rules',
      },
    ],
    moderatedAt: null,
    blockedMedia: [],
  },
  alertStatus: 'open',
  coverUrl: `/platform/moderation/media/${MEDIA_ID}/preview`,
  mediaAlerts: 1,
  createdAt: NOW,
  updatedAt: NOW,
}

const mediaCore = {
  id: MEDIA_ID,
  kind: 'image' as const,
  status: 'approved' as const,
  alertStatus: 'open' as const,
  score: 0.56,
  reason:
    'La foto podría tener contenido para adultos. Sigue publicada y la plataforma la revisará.',
  previewUrl: `/media/${TENANT.id}/properties/${MEDIA_ID}/thumb.webp`,
  url: `/media/${TENANT.id}/properties/${MEDIA_ID}/image.webp`,
  originalName: 'sala.jpg',
  restorable: false,
  blocksPublication: false,
  createdAt: NOW,
  moderatedAt: NOW,
}

const detail: ModerationPropertyDetail = {
  ...summary,
  description: 'Apartamento iluminado con cocina integral.',
  amenities: ['Piscina'],
  zone: 'Laureles',
  bedrooms: 3,
  bathrooms: 2,
  parkingSpots: 1,
  totalArea: 85,
  builtArea: 82,
  yearBuilt: 2015,
  stratum: 4,
  gallery: [
    { url: mediaCore.url, kind: 'image', previewUrl: mediaCore.previewUrl, media: mediaCore },
  ],
}

const media: ModerationMediaItem = {
  ...mediaCore,
  tenant: TENANT,
  properties: [{ id: PROP_ID, title: summary.title }],
}

const overview: PlatformOverview = {
  requests: { new: 0, contacted: 0, approved: 0, rejected: 0 },
  tenants: { total: 1, active: 1, suspended: 0, inPortal: 1 },
  moderation: { pendingProperties: 1, mediaInReview: 1 },
}
const page = <T,>(items: T[]) => ({
  success: true,
  data: { items, total: items.length, page: 1, pageSize: 20, totalPages: 1 },
})

let decisions: { path: string; body: unknown }[] = []
const server = setupServer(
  http.get(`${API_BASE}/platform/overview`, () =>
    HttpResponse.json({ success: true, data: overview }),
  ),
  http.get(`${API_BASE}/platform/moderation/properties`, () => HttpResponse.json(page([summary]))),
  http.get(`${API_BASE}/platform/moderation/properties/${PROP_ID}`, () =>
    HttpResponse.json({ success: true, data: detail }),
  ),
  http.post(
    `${API_BASE}/platform/moderation/properties/${PROP_ID}/decision`,
    async ({ request }) => {
      const body = (await request.json()) as { decision: string; reason?: string }
      decisions.push({ path: 'property', body })
      return HttpResponse.json({
        success: true,
        data: {
          ...detail,
          moderation: {
            ...detail.moderation,
            status: body.decision === 'hide' ? 'hidden' : 'approved',
            reason: body.reason ?? null,
          },
          alertStatus: 'reviewed',
        },
      })
    },
  ),
  http.get(`${API_BASE}/platform/moderation/media`, () => HttpResponse.json(page([media]))),
  http.post(`${API_BASE}/platform/moderation/media/${MEDIA_ID}/decision`, async ({ request }) => {
    const body = (await request.json()) as { decision: string }
    decisions.push({ path: 'media', body })
    return HttpResponse.json({ success: true, data: { ...media, alertStatus: 'reviewed' } })
  }),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  decisions = []
})
afterAll(() => server.close())

async function renderQueue(path: string) {
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => <Outlet />,
  })
  // La consola vive dentro del layout del panel (`/_app/plataforma/...`).
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const layout = createRoute({
    getParentRoute: () => app,
    path: '/plataforma',
    component: () => <Outlet />,
  })
  const queue = createRoute({
    getParentRoute: () => layout,
    path: '/moderacion',
    validateSearch: validateModerationSearch,
    component: ModerationPage,
  })
  const queryClient = createTestQueryClient()
  const s = makeSession('admin')
  queryClient.setQueryData(queryKeys.session, {
    ...s,
    user: { ...s.user, platformAdmin: true, twoFactorEnabled: true },
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([layout.addChildren([queue])])]),
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return router
}

describe('alertas de moderación (consola)', () => {
  it('propiedades con alertas sin revisar: publicada, motivo, alertas y fotos con aviso', async () => {
    await renderQueue('/plataforma/moderacion')
    const row = await screen.findByRole('button', {
      name: /^(?!Acciones).*Apartamento con balcón en Laureles/,
    })
    expect(within(row).getByText(TENANT.name)).toBeTruthy()
    expect(within(row).getByText(/El precio de venta parece muy bajo/)).toBeTruthy()
    expect(within(row).getAllByText('Publicada').length).toBeGreaterThan(0)
    expect(within(row).getAllByText('1 alerta').length).toBeGreaterThan(0)
    expect(within(row).getAllByText('1 foto con alerta').length).toBeGreaterThan(0)
    expect(screen.queryByText(/por revisar ·|En revisión/)).toBeNull()
    // La portada privada se pinta difuminada y con el prefijo de la API.
    const img = row.querySelector('img')
    expect(img?.getAttribute('src')).toBe(`${API_BASE}${summary.coverUrl}`)
    expect(img?.className).toMatch(/blur-xl/)
  })

  it('ocultar exige motivo y lo envía', async () => {
    const user = userEvent.setup()
    await renderQueue(`/plataforma/moderacion?id=${PROP_ID}`)
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText(/El precio de venta parece muy bajo/)).toBeTruthy()
    // Vista previa sensible: oculta hasta "Mostrar".
    await user.click(within(sheet).getByRole('button', { name: 'Mostrar' }))

    await user.click(within(sheet).getByRole('button', { name: 'Ocultar del portal' }))
    const confirm = await screen.findByRole('dialog', { name: 'Ocultar la propiedad' })
    const submit = within(confirm).getByRole('button', { name: 'Ocultar' })
    expect((submit as HTMLButtonElement).disabled).toBe(true)
    await user.type(within(confirm).getByRole('textbox'), 'Las fotos no son del inmueble')
    await user.click(submit)
    await waitFor(() =>
      expect(decisions).toEqual([
        { path: 'property', body: { decision: 'hide', reason: 'Las fotos no son del inmueble' } },
      ]),
    )
  })

  it('marcar revisada desde el panel lateral', async () => {
    const user = userEvent.setup()
    await renderQueue(`/plataforma/moderacion?id=${PROP_ID}`)
    const sheet = await screen.findByRole('dialog')
    await user.click(await within(sheet).findByRole('button', { name: 'Marcar revisada' }))
    await waitFor(() =>
      expect(decisions).toEqual([{ path: 'property', body: { decision: 'reviewed' } }]),
    )
  })

  it('una propiedad oculta se puede volver a mostrar', async () => {
    const user = userEvent.setup()
    server.use(
      http.get(`${API_BASE}/platform/moderation/properties/${PROP_ID}`, () =>
        HttpResponse.json({
          success: true,
          data: {
            ...detail,
            alertStatus: 'reviewed',
            moderation: { ...detail.moderation, status: 'hidden', reason: 'Fotos ajenas' },
          },
        }),
      ),
    )
    await renderQueue(`/plataforma/moderacion?id=${PROP_ID}`)
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('Fotos ajenas')).toBeTruthy()
    const reviewed = within(sheet).getByRole('button', { name: 'Sin alertas por revisar' })
    expect((reviewed as HTMLButtonElement).disabled).toBe(true)
    await user.click(within(sheet).getByRole('button', { name: 'Volver a mostrar' }))
    await waitFor(() =>
      expect(decisions).toEqual([{ path: 'property', body: { decision: 'unhide' } }]),
    )
  })

  it('fotos y videos: probabilidad del modelo, propiedades que la usan y marcar revisada', async () => {
    const user = userEvent.setup()
    await renderQueue('/plataforma/moderacion?tab=media')
    const card = (await screen.findByText(/En: Apartamento con balcón/)).closest('li')
    expect(card).toBeTruthy()
    const scope = within(card as HTMLElement)
    expect(scope.getByText('56 %')).toBeTruthy()
    expect(scope.getByText('Publicada con aviso')).toBeTruthy()
    await user.click(scope.getByRole('button', { name: 'Revisada' }))
    await waitFor(() =>
      expect(decisions).toEqual([{ path: 'media', body: { decision: 'reviewed' } }]),
    )
  })

  it('la URL acepta la vista y la inmobiliaria', () => {
    expect(
      validateModerationSearch({ view: 'hidden', tenant: TENANT.id, status: 'pending' }),
    ).toMatchObject({ view: 'hidden', tenant: TENANT.id })
    expect(validateModerationSearch({ view: 'pending' }).view).toBeUndefined()
  })
})

describe('avisos en el panel de la inmobiliaria', () => {
  it('con alerta: publicada igual, motivo y qué hacer', () => {
    render(
      <ModerationNotice
        moderation={{
          status: 'approved',
          reason: null,
          flags: summary.moderation.flags,
          moderatedAt: null,
          blockedMedia: [],
        }}
      />,
    )
    const notice = screen.getByRole('status', { name: 'Avisos del filtro automático' })
    expect(within(notice).getByText(/El precio de venta parece muy bajo \(1\.000\)/)).toBeTruthy()
    expect(within(notice).getByText(/ya está publicada/)).toBeTruthy()
    expect(screen.queryByText(/en revisión/i)).toBeNull()
  })

  it('oculta por la plataforma: muestra el motivo y qué hacer', () => {
    render(
      <ModerationNotice
        context="form"
        moderation={{
          status: 'hidden',
          reason: 'Las fotos no corresponden al inmueble',
          flags: [],
          moderatedAt: NOW,
          blockedMedia: [],
        }}
      />,
    )
    const notice = screen.getByRole('status', { name: 'Propiedad oculta por la plataforma' })
    expect(within(notice).getByText('Las fotos no corresponden al inmueble')).toBeTruthy()
    expect(within(notice).getByText(/la plataforma la revisará de nuevo/)).toBeTruthy()
  })

  it('publicada sin alertas ni consejos: no muestra nada', () => {
    const { container } = render(
      <ModerationNotice
        moderation={{
          status: 'approved',
          reason: null,
          flags: [],
          moderatedAt: null,
          blockedMedia: [],
        }}
      />,
    )
    expect(container.textContent).toBe('')
  })
})
