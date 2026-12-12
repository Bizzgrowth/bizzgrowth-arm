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
import { act, render, screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { queryKeys } from '@/lib/query-keys'
import { AppLayout } from '../../src/features/shell/app-layout'
import { createTestQueryClient, makeSession } from './utils'

/** Ayudantes del asistente IA flotante: panel autenticado en memoria + API del chat. */

export const CHAT_URL = '*/api/v1/dashboard/chat'
export const HISTORY_URL = '*/api/v1/dashboard/chat/history'

export const ok = (data: unknown, status = 200) =>
  HttpResponse.json({ success: true, data }, { status })
export const fail = (status: number, code: string, message: string) =>
  HttpResponse.json({ success: false, error: { code, message } }, { status })

/** Historial vacío y borrado OK (lo que casi todas las pruebas necesitan). */
export const historyHandlers = [
  http.get(HISTORY_URL, () => ok({ messages: [] })),
  http.delete(HISTORY_URL, () => ok({ deleted: 2 })),
]

/** Renderiza el layout del panel (con la burbuja) en `path`; cada página muestra su <h1>. */
export async function renderPanel(role: UserRole = 'admin', path = '/dashboard') {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_app',
    component: AppLayout,
  })
  const page = (title: string) => () => <h1>{title}</h1>
  const children = [
    ['/dashboard', 'Inicio'],
    ['/leads', 'Leads'],
    ['/leads/$id', 'Detalle del lead'],
    ['/appointments', 'Citas'],
  ].map(([p, t]) =>
    createRoute({
      getParentRoute: () => appRoute,
      path: p as string,
      component: page(t as string),
    }),
  )
  const router = createRouter({
    routeTree: rootRoute.addChildren([appRoute.addChildren(children)]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1 })
  const navigate = async (to: string) => {
    await act(() => router.navigate({ to }))
  }
  return { ...utils, router, queryClient, navigate }
}

export const launcher = () => screen.getByRole('button', { name: /asistente IA/ })
export const chatWindow = () => document.getElementById('asistente-ia')
export const questionInput = () =>
  screen.findByLabelText<HTMLTextAreaElement>('Pregunta para el asistente de datos')
