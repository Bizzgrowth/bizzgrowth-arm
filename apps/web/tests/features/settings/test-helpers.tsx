import type { UserRole } from '@inmobiliaria/contracts'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession } from '../../support/utils'

export interface ApiCall {
  method: string
  path: string
  body: unknown
  /** Parámetros de la URL (?archived=true…). */
  query: Record<string, string>
}

type Handler = (call: ApiCall) => { status?: number; body: unknown }

/**
 * Sustituye `fetch` por un enrutador mínimo: `routes['GET /v1/tenant'] = () => ({ body })`.
 * Las respuestas se envuelven en `{ success: true, data }` salvo que el estado sea >= 400.
 * Devuelve el registro de llamadas para afirmar sobre los cuerpos enviados.
 */
export function stubApi(routes: Record<string, Handler>) {
  const calls: ApiCall[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/api/, '')
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : init?.body
    const call = { method, path, body, query: Object.fromEntries(url.searchParams) }
    calls.push(call)
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ')
      if (m !== method || !p) return false
      const re = new RegExp(`^${p.replace(/:[^/]+/g, '[^/]+')}$`)
      return re.test(path)
    })
    const handler = key ? routes[key] : undefined
    if (!handler) {
      return Response.json(
        { success: false, error: { code: 'NOT_FOUND', message: `Sin mock: ${method} ${path}` } },
        { status: 404 },
      )
    }
    const res = handler(call)
    const status = res.status ?? 200
    return Response.json(status >= 400 ? res.body : { success: true, data: res.body }, { status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

/** Render con QueryClient (con sesión del rol indicado) y TooltipProvider. */
export function renderWithSession(
  ui: ReactNode,
  {
    role = 'admin',
    queryClient = createTestQueryClient(),
  }: { role?: UserRole; queryClient?: QueryClient } = {},
) {
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...utils, queryClient }
}
