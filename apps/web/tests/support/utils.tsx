import type { AuthSession, UserRole } from '@inmobiliaria/contracts'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'

export function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Number.POSITIVE_INFINITY } },
  })
}

export function makeSession(role: UserRole = 'admin'): AuthSession {
  return {
    user: { id: 'u1', email: 'ana@sol.co', name: 'Ana Gómez', image: null, role },
    session: { id: 's1', expiresAt: new Date('2030-01-01T00:00:00Z') },
    tenant: { id: 't1', name: 'Inmobiliaria Sol', slug: 'sol', logoUrl: null },
  }
}

/** Renderiza `ui` dentro de un router en memoria (para componentes con <Link>/useNavigate). */
export async function renderWithRouter(
  ui: ReactNode,
  { queryClient = createTestQueryClient() }: { queryClient?: QueryClient } = {},
) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <>{ui}</>,
  })
  const anyRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    component: () => <p>otra ruta</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, anyRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...utils, router, queryClient }
}
