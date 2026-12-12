import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { inboxHandlers } from '@/mocks/handlers/inbox'
import { inboxToolHandlers } from '@/mocks/handlers/inbox-tools'
import { leadHandlers } from '@/mocks/handlers/leads'
import { InboxPage } from '../../../src/features/inbox/components/inbox-page'
import { type InboxSearch, validateInboxSearch } from '../../../src/features/inbox/search'
import { axeViolations } from '../../support/axe'
import { createTestQueryClient, makeSession } from '../../support/utils'

/*
 * Bandeja (P5) con los mocks de MSW: lista virtualizada, filtros con conteo, abrir una
 * conversación (marca leída), responder, tomar/soltar, plantilla de reapertura (Meta fuera de
 * 24 h), permisos por rol (solo lectura sin compositor) y la navegación del móvil (`?c=`).
 */

const server = setupServer(...inboxToolHandlers, ...inboxHandlers, ...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

beforeEach(() => {
  // happy-dom no maqueta: el virtualizador necesita un alto para pintar filas.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2000)
})

const USER_ID = '0f1e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f'

/** Sesión del mock de auth (el mock de la bandeja la usa para "tomar" y "mías"). */
function mockSession(role: UserRole) {
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({
      sessionUserId: USER_ID,
      users: [{ id: USER_ID, role, name: 'Ana Gómez', email: 'ana@sol.co' }],
    }),
  )
}

async function renderInbox(url = '/bandeja', role: UserRole = 'admin') {
  mockSession(role)
  const root = createRootRoute({ component: () => <Outlet /> })
  const app = createRoute({ getParentRoute: () => root, id: '_app', component: () => <Outlet /> })
  const page = createRoute({
    getParentRoute: () => app,
    path: 'bandeja',
    validateSearch: validateInboxSearch,
    component: function Bandeja() {
      const search = page.useSearch() as InboxSearch
      const navigate = page.useNavigate()
      return (
        <InboxPage
          search={search}
          onSearchChange={(patch) =>
            void navigate({ search: (prev) => validateInboxSearch({ ...prev, ...patch }) })
          }
        />
      )
    },
  })
  const lead = createRoute({ getParentRoute: () => app, path: 'leads/$id', component: () => null })
  const settings = createRoute({
    getParentRoute: () => app,
    path: 'settings',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([page, lead, settings])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = createTestQueryClient()
  const session = makeSession(role)
  queryClient.setQueryData(queryKeys.session, {
    ...session,
    user: { ...session.user, id: USER_ID },
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1, name: 'Bandeja' })
  return router
}

const list = () => screen.findByRole('list', { name: 'Conversaciones' })
const row = async (name: string | RegExp) =>
  within(await list()).findByRole('button', {
    name: new RegExp(typeof name === 'string' ? name : name.source),
  })

describe('Bandeja: lista y filtros', () => {
  it('lista las conversaciones con canal, vista previa e insignias, y conteos por filtro', async () => {
    await renderInbox()
    expect(await row('Daniela Cárdenas')).toBeTruthy()
    expect(await row('@sofi.home')).toBeTruthy()
    const natalia = await row('Natalia Herrera')
    expect(within(natalia).getByText('Escalada')).toBeTruthy()
    expect(within(natalia).getByText('Empleado IA en pausa')).toBeTruthy()
    const chips = screen.getByRole('group', { name: 'Filtrar conversaciones' })
    await waitFor(() =>
      expect(within(chips).getByRole('button', { name: /Escaladas\s*1/ })).toBeTruthy(),
    )
  })

  it('el chip "Escaladas" filtra (y queda en la URL)', async () => {
    const router = await renderInbox()
    await userEvent.click(await screen.findByRole('button', { name: /^Escaladas/ }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ f: 'escalated' }))
    // Cada fila: el chat y su menú rápido; se cuentan las filas.
    await waitFor(async () =>
      expect((await list()).querySelectorAll('[data-inbox-row]')).toHaveLength(1),
    )
    expect(await row('Natalia Herrera')).toBeTruthy()
  })
})

describe('Bandeja: conversación', () => {
  it('abrir una conversación la marca leída y muestra cabecera, estado y compositor', async () => {
    const router = await renderInbox()
    const santiago = await row('Santiago Mejía')
    await userEvent.click(santiago)
    await waitFor(() => expect(router.state.location.search).toHaveProperty('c'))
    const chat = await screen.findByRole('region', { name: 'Conversación con Santiago Mejía' })
    // El contacto abre su perfil (como WhatsApp).
    expect(
      within(chat).getByRole('button', { name: 'Ver el perfil de Santiago Mejía' }),
    ).toBeTruthy()
    expect(within(chat).getByText('El Empleado IA está respondiendo')).toBeTruthy()
    expect(within(chat).getByRole('textbox', { name: 'Respuesta' })).toBeTruthy()
    await waitFor(async () =>
      expect(within(await row('Santiago Mejía')).queryByText('Sin leer')).toBeNull(),
    )
    expect(
      await axeViolations(document.body, [
        'button-name',
        'link-name',
        'label',
        'list',
        'listitem',
        'definition-list',
        'dlitem',
        'aria-allowed-attr',
        'heading-order',
      ]),
    ).toEqual([])
  })

  it('responder envía el mensaje y limpia la caja', async () => {
    await renderInbox()
    await userEvent.click(await row('Laura Vanegas'))
    const box = await screen.findByRole('textbox', { name: 'Respuesta' })
    await userEvent.type(box, 'Hola, te escribe Ana')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar mensaje' }))
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''))
  })

  it('el interruptor del asistente: apagarlo = la atiendes tú; encenderlo lo reanuda', async () => {
    await renderInbox()
    await userEvent.click(await row('Paula Andrea Toro'))
    const chat = await screen.findByRole('region', { name: /Conversación con Paula/ })
    await userEvent.click(within(chat).getByRole('switch', { name: 'Empleado IA encendido' }))
    expect(await within(chat).findByText('La atiendes tú: el Empleado IA no responde')).toBeTruthy()
    await userEvent.click(await within(chat).findByRole('switch', { name: 'Empleado IA apagado' }))
    expect(await within(chat).findByText('El Empleado IA está respondiendo')).toBeTruthy()
  })

  it('Meta fuera de 24 h: solo la plantilla de reapertura; luego espera la respuesta', async () => {
    await renderInbox()
    await userEvent.click(await row('Camila Ospina'))
    const chat = await screen.findByRole('region', { name: /Conversación con Camila/ })
    expect(within(chat).queryByRole('textbox', { name: 'Respuesta' })).toBeNull()
    await userEvent.click(
      within(chat).getByRole('button', { name: 'Enviar plantilla de reapertura' }),
    )
    expect(await within(chat).findByText(/Ya se envió el mensaje de reapertura/)).toBeTruthy()
  })

  it('QR fuera de 24 h: avisa que es un único mensaje y ofrece el sugerido', async () => {
    await renderInbox()
    await userEvent.click(await row('Felipe Correa'))
    const chat = await screen.findByRole('region', { name: /Conversación con Felipe/ })
    expect(within(chat).getByText(/este será tu único mensaje/)).toBeTruthy()
    expect(within(chat).getByRole('button', { name: 'Usar el mensaje sugerido' })).toBeTruthy()
  })
})

describe('Bandeja: permisos y móvil', () => {
  it('solo lectura: ve la conversación sin tomar ni responder (paridad con la API)', async () => {
    await renderInbox('/bandeja', 'read_only')
    await userEvent.click(await row('Daniela Cárdenas'))
    const chat = await screen.findByRole('region', { name: /Conversación con Daniela/ })
    expect(within(chat).getByText(/Solo lectura/)).toBeTruthy()
    expect(within(chat).queryByRole('switch')).toBeNull()
    expect(within(chat).queryByRole('textbox')).toBeNull()
  })

  it('móvil: "Volver a la lista" cierra la conversación (quita ?c=)', async () => {
    await renderInbox()
    await userEvent.click(await row('Daniela Cárdenas'))
    await screen.findByRole('region', { name: /Conversación con Daniela/ })
    await userEvent.click(screen.getByRole('button', { name: 'Volver a la lista' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: /Conversación con Daniela/ })).toBeNull(),
    )
  })
})

describe('validateInboxSearch', () => {
  it('descarta valores desconocidos y conserva los válidos', () => {
    expect(
      validateInboxSearch({
        c: '00000000-0000-4000-8000-000000000001',
        f: 'unread',
        channel: 'telegram',
        q: '  ana ',
        status: 'all',
      }),
    ).toEqual({ c: '00000000-0000-4000-8000-000000000001', f: 'unread', q: 'ana' })
  })
})
