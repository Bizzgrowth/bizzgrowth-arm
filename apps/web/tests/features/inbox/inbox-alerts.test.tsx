import type { AuthSession } from '@inmobiliaria/contracts'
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
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { okJson } from '@/mocks/handlers/crm-seed'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxItemsNow, inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { v1 } from '@/mocks/handlers/shared-b'
import { AppLayout } from '../../../src/features/shell/app-layout'
import { FakeEventSource } from '../../support/fake-event-source'
import { renderInboxPage } from '../../support/inbox-page-render'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Sonido y aviso de no leídos en TODO el panel con UNA conexión en vivo: estando en Leads
 * (sin la Bandeja) suena el mensaje de un cliente y el «(N)» y el punto rojo de la pestaña siguen
 * los conteos; sin permiso de la Bandeja no hay nada de eso; al cerrar sesión no queda rastro.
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

let unread = 3
const countCalls: number[] = []
const server = setupServer(
  http.get(v1('/inbox/counts'), () => {
    countCalls.push(Date.now())
    return okJson({ all: 9, unread, mine: 0, escalated: 0, paused: 0 })
  }),
  ...inboxToolHandlers,
  ...inboxHandlers,
  ...leadHandlers,
)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  countCalls.length = 0
  unread = 3
  deny.clear()
  document.title = ''
})
afterAll(() => server.close())

const tones = vi.fn()
class FakeAudioContext extends EventTarget {
  state = 'running'
  currentTime = 0
  destination = {}
  resume = async () => {}
  createOscillator() {
    tones()
    const node = { connect: () => ({ connect: () => {} }) }
    return { ...node, type: '', frequency: { value: 0 }, start: () => {}, stop: () => {} }
  }
  createGain() {
    const ramp = { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }
    return { gain: ramp, connect: () => ({ connect: () => {} }) }
  }
}
/** Cada tono son dos notas. */
const played = () => tones.mock.calls.length / 2

let visibility: DocumentVisibilityState = 'visible'
beforeEach(() => {
  FakeEventSource.instances = []
  tones.mockClear()
  visibility = 'visible'
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  // Ícono de la pestaña: canvas e imagen base falsos (jsdom no dibuja).
  const ctx = { drawImage() {}, beginPath() {}, arc() {}, fill() {}, fillText() {} }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,X')
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null
      complete = true
      naturalWidth = 48
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    },
  )
})

const badge = () => document.getElementById('inmo-tab-badge') as HTMLLinkElement | null
const clientMessage = (role = 'user') => ({
  id: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  leadId: crypto.randomUUID(),
  role,
  preview: 'hola',
})

/** El panel real (`AppLayout`) en Leads, sin la Bandeja montada. */
async function renderLeads(session: AuthSession = makeSession('agent')) {
  document.title = 'Leads · Bizzgrowth ARM'
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, session)
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: AppLayout })
  const page = (path: string, title: string, parent: typeof root | typeof app) =>
    createRoute({ getParentRoute: () => parent, path, component: () => <h1>{title}</h1> })
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([page('/leads', 'Leads', app)]),
      page('/login', 'Entrar', root),
    ]),
    history: createMemoryHistory({ initialEntries: ['/leads'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1, name: 'Leads' })
  const sse = () => {
    const [only] = FakeEventSource.live()
    if (!only) throw new Error('sin conexión en vivo')
    return only
  }
  return { router, queryClient, sse }
}

describe('fuera de la Bandeja (Leads)', () => {
  it('el mensaje de un cliente suena y el «(N)» y el punto rojo siguen los conteos', async () => {
    const { sse } = await renderLeads()
    await waitFor(() => expect(document.title).toBe('(3) Leads · Bizzgrowth ARM'))
    await waitFor(() => expect(badge()?.href).toContain('data:image/png'))
    act(() => sse().open())
    // La respuesta del Empleado IA o de un asesor no suena.
    act(() => sse().emitEvent('message.created', clientMessage('assistant')))
    expect(played()).toBe(0)
    // Con la pestaña oculta los conteos se piden al instante (sin temporizadores).
    visibility = 'hidden'
    unread = 4
    countCalls.length = 0
    act(() => sse().emitEvent('message.created', clientMessage()))
    expect(played()).toBe(1)
    await waitFor(() => expect(countCalls.length).toBeGreaterThan(0), { timeout: 400 })
    await waitFor(() => expect(document.title).toBe('(4) Leads · Bizzgrowth ARM'))
  })

  it('otra pantalla cambia el título al navegar y el número vuelve a ponerse', async () => {
    await renderLeads()
    await waitFor(() => expect(document.title).toBe('(3) Leads · Bizzgrowth ARM'))
    document.title = 'Propiedades · Bizzgrowth ARM'
    await waitFor(() => expect(document.title).toBe('(3) Propiedades · Bizzgrowth ARM'))
  })

  it('el interruptor del menú de la cuenta apaga el tono (la misma preferencia que la Bandeja)', async () => {
    const { sse } = await renderLeads()
    act(() => sse().open())
    const aside = screen.getByRole('complementary', { name: 'Barra lateral' })
    await userEvent.click(within(aside).getByRole('button', { name: /Cuenta de/ }))
    const item = await screen.findByRole('menuitem', { name: /Sonido de mensajes/ })
    expect(item.textContent).toContain('Activado')
    await userEvent.click(item)
    await waitFor(() => expect(item.textContent).toContain('Apagado'))
    act(() => sse().emitEvent('message.created', clientMessage()))
    expect(played()).toBe(0)
    expect(localStorage.getItem('inmo-inbox-sound:u1')).toBe('0')
  })

  it('al cerrar sesión no quedan «(N)», punto rojo ni conexión abierta', async () => {
    const { router, queryClient } = await renderLeads()
    await waitFor(() => expect(document.title).toBe('(3) Leads · Bizzgrowth ARM'))
    await waitFor(() => expect(badge()?.href).toContain('data:image/png'))
    // Lo mismo que `useLogout`: caché limpia, sin sesión y a /login (se desmonta el panel).
    await act(async () => {
      queryClient.clear()
      queryClient.setQueryData(queryKeys.session, null)
      await router.navigate({ to: '/login' })
    })
    await screen.findByRole('heading', { level: 1, name: 'Entrar' })
    expect(document.title).toBe('Leads · Bizzgrowth ARM')
    expect(badge()?.href).toContain('/favicon.svg')
    expect(FakeEventSource.live()).toHaveLength(0)
  })
})

describe('sin permiso de la Bandeja', () => {
  it('no se suscribe a chats: sin conteos, sin sonido y sin aviso en la pestaña', async () => {
    // Sin citas tampoco (el contador de citas también usa la conexión en vivo).
    deny.add('conversations:read').add('appointments:read')
    await renderLeads()
    await new Promise((r) => setTimeout(r, 50))
    // Nadie más en el panel escucha: ni siquiera se abre la conexión.
    expect(FakeEventSource.instances).toHaveLength(0)
    expect(countCalls).toHaveLength(0)
    expect(document.title).toBe('Leads · Bizzgrowth ARM')
    const aside = screen.getByRole('complementary', { name: 'Barra lateral' })
    await userEvent.click(within(aside).getByRole('button', { name: /Cuenta de/ }))
    await screen.findByRole('menuitem', { name: /Atajos de teclado/ })
    expect(screen.queryByRole('menuitem', { name: /Sonido de mensajes/ })).toBeNull()
  })
})

describe('en la Bandeja', () => {
  it('una sola conexión aunque estén montados el marco y la Bandeja; el chat abierto también suena', async () => {
    const [open] = inboxItemsNow()
    if (!open) throw new Error('sin chats de ejemplo')
    await renderInboxPage(`/bandeja?c=${open.conversationId}`)
    await screen.findByRole('button', { name: 'Cerrar chat' })
    expect(FakeEventSource.instances).toHaveLength(1)
    const sse = FakeEventSource.instances[0]
    act(() => sse?.open())
    act(() => {
      sse?.emitEvent('message.created', {
        ...clientMessage(),
        conversationId: open.conversationId,
        leadId: open.lead.id,
      })
    })
    expect(played()).toBe(1)
  })
})
