import type { AppointmentItem, AppointmentUnseenItem } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { okJson } from '@/mocks/handlers/crm-seed'
import { v1 } from '@/mocks/handlers/shared-b'
import { AppointmentList } from '../../../src/features/appointments/components/appointment-list'
import { AppLayout } from '../../../src/features/shell/app-layout'
import { FakeEventSource } from '../../support/fake-event-source'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Contador «nuevas» de «Citas» en el menú lateral: sube con el evento en vivo (también con
 * la pestaña oculta, sin esperar), al abrir Citas baja a 0 en el servidor pero las tarjetas siguen
 * marcadas «Nueva · Empleado IA» durante la visita, avisa con un toast estando en otra pantalla y
 * un rol sin citas no tiene contador, ni consultas, ni conexión.
 */

const deny = vi.hoisted(() => new Set<string>())
vi.mock('@/features/auth/use-permissions', async (load) => {
  const real = await load<typeof import('@/features/auth/use-permissions')>()
  const { useCallback } = await import('react')
  return {
    usePermissions: () => {
      const p = real.usePermissions()
      const base = p.can
      const can = useCallback(
        (perm: Parameters<typeof base>[0]) => !deny.has(perm) && base(perm),
        [base],
      )
      return { ...p, can }
    },
  }
})

const toasts = vi.hoisted(() => [] as string[])
vi.mock('@/lib/toast', () => {
  const push = (m: unknown) => void toasts.push(String(m))
  return {
    toast: { info: push, success: push, error: push, warning: push, message: push },
    TOAST_MS: 4500,
  }
})

const ID1 = '00000000-0000-4000-8000-000000000201'
const ID2 = '00000000-0000-4000-8000-000000000202'

function appointment(id: string, name: string): AppointmentItem {
  return {
    id,
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    propertyId: null,
    scheduledAt: '2030-01-10T15:00:00.000Z',
    durationMinutes: 60,
    status: 'scheduled',
    assignedTo: null,
    notes: null,
    reminder24hSent: false,
    reminder1hSent: false,
    ownerNotifiedAt: null,
    createdAt: '2029-12-01T15:00:00.000Z',
    updatedAt: '2029-12-01T15:00:00.000Z',
    lead: {
      id: '00000000-0000-4000-8000-000000000002',
      name,
      phone: '+573001112233',
      channel: 'whatsapp',
      avatarUrl: null,
    },
    property: null,
    assignedUser: null,
    propertyUnavailable: false,
  }
}

const byAssistant: AppointmentUnseenItem = {
  id: ID1,
  kind: 'created',
  source: 'assistant',
  actor: null,
  at: '2029-12-01T15:30:00.000Z',
}

let pending: AppointmentUnseenItem[] = []
const unseenCalls: number[] = []
const seenBodies: unknown[] = []
const server = setupServer(
  http.get(v1('/appointments/unseen'), () => {
    unseenCalls.push(Date.now())
    return okJson({ count: pending.length, latestAt: pending[0]?.at ?? null, items: pending })
  }),
  http.post(v1('/appointments/seen'), async ({ request }) => {
    const body = (await request.json()) as { upTo: string }
    seenBodies.push(body)
    pending = pending.filter((i) => i.at > body.upTo)
    return okJson({ seenAt: body.upTo })
  }),
  http.get(v1('/inbox/counts'), () =>
    okJson({ all: 0, unread: 0, mine: 0, escalated: 0, paused: 0 }),
  ),
  http.get(/.*/, () => HttpResponse.json({ success: true, data: null })),
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  pending = []
  unseenCalls.length = 0
  seenBodies.length = 0
  toasts.length = 0
  deny.clear()
})
afterAll(() => server.close())

let visibility: DocumentVisibilityState = 'visible'
beforeEach(() => {
  FakeEventSource.instances = []
  visibility = 'visible'
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

/** El panel real (`AppLayout`) con Leads y una lista de Citas. */
async function renderPanel(path = '/leads') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: AppLayout })
  const leads = createRoute({
    getParentRoute: () => app,
    path: '/leads',
    component: () => <h1>Leads</h1>,
  })
  const citas = createRoute({
    getParentRoute: () => app,
    path: '/appointments',
    component: () => (
      <>
        <h1>Citas</h1>
        <AppointmentList items={[appointment(ID1, 'Daniela'), appointment(ID2, 'Mateo')]} />
      </>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([leads, citas])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1 })
  const sse = () => {
    const [only] = FakeEventSource.live()
    if (!only) throw new Error('sin conexión en vivo')
    return only
  }
  return { router, sse }
}

const citasLink = () =>
  within(screen.getByRole('complementary', { name: 'Barra lateral' })).getByRole('link', {
    name: /^Citas/,
  })
const badgeText = () => citasLink().querySelector('[data-nav-badge]')?.textContent ?? null
const event = (type: string) => ({
  id: ID1,
  scheduledAt: '2030-01-10T15:00:00.000Z',
  status: type === 'appointment.created' ? 'scheduled' : 'cancelled',
})

describe('contador de «Citas» en el menú', () => {
  it('sube con el evento en vivo, también con la pestaña oculta y al instante; avisa con un toast', async () => {
    const { sse } = await renderPanel()
    await waitFor(() => expect(unseenCalls.length).toBeGreaterThan(0))
    expect(badgeText()).toBeNull()
    act(() => sse().open())

    visibility = 'hidden'
    pending = [byAssistant]
    unseenCalls.length = 0
    act(() => sse().emitEvent('appointment.created', event('appointment.created')))
    await waitFor(() => expect(unseenCalls.length).toBeGreaterThan(0), { timeout: 400 })
    await waitFor(() => expect(badgeText()).toBe('1, 1 cita nueva'))
    expect(citasLink().getAttribute('href')).toBe('/appointments')
    // En móvil (menú cerrado) el botón del menú también lo avisa.
    expect(screen.getByRole('button', { name: 'Abrir menú · 1 cita nueva' })).toBeTruthy()
    await waitFor(() => expect(toasts).toEqual(['Nueva cita agendada por el Empleado IA']))

    // Una reprogramación de la misma cita no repite el aviso de «nueva».
    pending = [{ ...byAssistant, kind: 'rescheduled', at: '2029-12-01T15:40:00.000Z' }]
    unseenCalls.length = 0
    act(() => sse().emitEvent('appointment.updated', event('appointment.updated')))
    await waitFor(() => expect(unseenCalls.length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(toasts).toHaveLength(1)
  })

  it('al abrir Citas baja a 0 en el servidor y las tarjetas nuevas quedan marcadas durante la visita', async () => {
    pending = [byAssistant]
    const { router, sse } = await renderPanel()
    await waitFor(() => expect(badgeText()).toBe('1, 1 cita nueva'))

    await act(() => router.navigate({ to: '/appointments' }))
    await screen.findByRole('heading', { level: 1, name: 'Citas' })
    await waitFor(() => expect(seenBodies).toEqual([{ upTo: byAssistant.at }]))
    expect(badgeText()).toBeNull()
    const nueva = await screen.findByText('Nueva · Empleado IA')
    expect(nueva.closest('article')?.textContent).toContain('Daniela')
    expect(document.querySelectorAll('article[data-new]')).toHaveLength(1)
    // En Citas, lo que llega en vivo se marca visto y se suma a las tarjetas (sin toast).
    act(() => sse().open())
    pending = [
      {
        id: ID2,
        kind: 'created',
        source: 'staff',
        actor: { id: '00000000-0000-4000-8000-000000000909', fullName: 'Laura Restrepo' },
        at: '2029-12-01T16:00:00.000Z',
      },
    ]
    act(() => sse().emitEvent('appointment.created', { ...event('appointment.created'), id: ID2 }))
    await screen.findByText('Nueva · Laura Restrepo')
    await waitFor(() => expect(seenBodies).toHaveLength(2))
    expect(badgeText()).toBeNull()
    expect(toasts).toHaveLength(0)

    // Al salir de Citas se acaba la visita: al volver ya no hay marcas.
    await act(() => router.navigate({ to: '/leads' }))
    await act(() => router.navigate({ to: '/appointments' }))
    await screen.findByRole('heading', { level: 1, name: 'Citas' })
    expect(screen.queryByText(/^Nueva ·/)).toBeNull()
  })

  it('en Citas con la pestaña oculta no se da por visto hasta volver a ella', async () => {
    visibility = 'hidden'
    pending = [byAssistant]
    await renderPanel('/appointments')
    await waitFor(() => expect(unseenCalls.length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    expect(seenBodies).toHaveLength(0)
    expect(badgeText()).toBe('1, 1 cita nueva')
    visibility = 'visible'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(seenBodies).toHaveLength(1))
    await screen.findByText('Nueva · Empleado IA')
  })
})

describe('sin permiso de citas', () => {
  it('no hay contador, ni consultas, ni conexión en vivo por citas', async () => {
    deny.add('appointments:read').add('conversations:read')
    pending = [byAssistant]
    await renderPanel()
    await new Promise((r) => setTimeout(r, 50))
    expect(unseenCalls).toHaveLength(0)
    expect(FakeEventSource.instances).toHaveLength(0)
    const aside = screen.getByRole('complementary', { name: 'Barra lateral' })
    expect(within(aside).queryByRole('link', { name: /^Citas/ })).toBeNull()
  })
})
