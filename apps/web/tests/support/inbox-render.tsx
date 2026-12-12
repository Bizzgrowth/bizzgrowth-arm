import type { UserRole } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession } from './utils'

/*
 * Renderiza un componente de la bandeja dentro de un router de memoria (enlaces a leads,
 * Configuración y la bandeja) con la sesión del rol y la del mock de auth (los mocks de MSW la
 * leen para permisos).
 */

export const INBOX_USER_ID = '0f1e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f'

export function mockAuthSession(role: UserRole) {
  localStorage.setItem(
    'inmo-mock-db-v2',
    JSON.stringify({
      sessionUserId: INBOX_USER_ID,
      users: [{ id: INBOX_USER_ID, role, name: 'Ana Gómez', email: 'ana@sol.co' }],
    }),
  )
}

export async function renderInRouter(ui: () => ReactNode, role: UserRole = 'admin') {
  mockAuthSession(role)
  const root = createRootRoute({ component: ui })
  const stub = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => null })
  const router = createRouter({
    routeTree: root.addChildren([stub('leads/$id'), stub('settings'), stub('bandeja')]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const queryClient = createTestQueryClient()
  const session = makeSession(role)
  queryClient.setQueryData(queryKeys.session, {
    ...session,
    user: { ...session.user, id: INBOX_USER_ID },
  })
  await router.load()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...view, queryClient, router }
}
