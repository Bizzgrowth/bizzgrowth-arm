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
import { render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { InboxPage } from '../../src/features/inbox/components/inbox-page'
import { InboxAlerts } from '../../src/features/inbox/inbox-alerts'
import { type InboxSearch, validateInboxSearch } from '../../src/features/inbox/search'
import { INBOX_USER_ID, mockAuthSession } from './inbox-render'
import { createTestQueryClient, makeSession } from './utils'

/*
 * La Bandeja completa (`InboxPage`) en un router de memoria con `?c=` en la URL, la sesión
 * del rol y la del mock de auth; el marco monta `InboxAlerts` como el panel real. Devuelve el router (para ver qué chat queda abierto) y el
 * cliente de consultas.
 */

export async function renderInboxPage(url = '/bandeja', role: UserRole = 'admin') {
  mockAuthSession(role)
  const root = createRootRoute({ component: () => <Outlet /> })
  // Como `AppLayout`: los avisos globales (sonido, conteos y pestaña) viven en el marco.
  const app = createRoute({
    getParentRoute: () => root,
    id: '_app',
    component: () => (
      <>
        <InboxAlerts />
        <Outlet />
      </>
    ),
  })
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
  const stub = (path: string) =>
    createRoute({ getParentRoute: () => app, path, component: () => null })
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([page, stub('leads/$id'), stub('settings'), stub('properties/$id')]),
    ]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = createTestQueryClient()
  const session = makeSession(role)
  queryClient.setQueryData(queryKeys.session, {
    ...session,
    user: { ...session.user, id: INBOX_USER_ID },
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
  return { router, queryClient }
}
