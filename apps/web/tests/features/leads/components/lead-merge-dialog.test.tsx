import { type LeadDetail, leadDetailSchema } from '@inmobiliaria/contracts'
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
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api-client'
import { API_BASE } from '@/lib/env'
import { queryKeys } from '@/lib/query-keys'
import { leads } from '@/mocks/handlers/crm-seed'
import { leadHandlers } from '@/mocks/handlers/leads'
import { LeadMergeDialog } from '../../../../src/features/leads/components/lead-merge-dialog'
import { createTestQueryClient, makeSession } from '../../../support/utils'

/*
 * unir con otro cliente desde el panel — buscar, vista previa, confirmación explícita y
 * nunca sin ella; se puede elegir cuál se conserva.
 */

const bodies: unknown[] = []
const server = setupServer(...leadHandlers)
beforeAll(() => server.listen())
afterEach(() => {
  server.resetHandlers()
  bodies.splice(0)
})
afterAll(() => server.close())

async function renderDialog(lead: LeadDetail, onOpenChange = vi.fn()) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const page = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <LeadMergeDialog lead={lead} open onOpenChange={onOpenChange} />,
  })
  const detail = createRoute({
    getParentRoute: () => root,
    path: 'leads/$id',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([page, detail]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('admin'))
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return { router, onOpenChange }
}

const detailOf = (id: string) => api.get(`/v1/leads/${id}`, { schema: leadDetailSchema })

describe('Unir con otro cliente', () => {
  it('busca, muestra la vista previa y solo une tras confirmar', async () => {
    const [a, b] = leads
    if (!a || !b) throw new Error('seed sin leads')
    const lead = await detailOf(a.id)
    server.use(
      http.post(`${API_BASE}/v1/leads/:id/merge`, async ({ request, params }) => {
        bodies.push({ id: params.id, ...((await request.json()) as object) })
        return HttpResponse.json({
          success: true,
          data: {
            leadId: String(params.id),
            mergedLeadId: b.id,
            moved: {
              conversations: 1,
              messages: 3,
              appointments: 0,
              escalations: 0,
              propertyViews: 0,
              memory: true,
            },
          },
        })
      }),
    )
    const user = userEvent.setup()
    const { onOpenChange } = await renderDialog(lead)
    const dialog = await screen.findByTestId('lead-merge-dialog')
    const search = within(dialog).getByLabelText('¿Con qué cliente lo unes?')
    await user.clear(search)
    await user.type(search, 'Santiago')
    await user.click(await within(dialog).findByRole('button', { name: /Santiago Mejía/ }))

    const keep = await within(dialog).findByText('Se conserva')
    expect(keep.closest('[data-role]')?.textContent).toContain('Daniela Cárdenas')
    expect(
      within(dialog).getByText('Se une y desaparece').closest('[data-role]')?.textContent,
    ).toContain('Santiago Mejía')
    const submit = within(dialog).getByRole('button', { name: 'Unir clientes' })
    expect(submit).toHaveProperty('disabled', true)

    // Elegir cuál se conserva.
    await user.click(within(dialog).getByRole('button', { name: /Conservar el otro cliente/ }))
    await waitFor(() =>
      expect(within(dialog).getByText('Se conserva').closest('[data-role]')?.textContent).toContain(
        'Santiago Mejía',
      ),
    )
    await user.click(within(dialog).getByRole('button', { name: /Conservar el otro cliente/ }))
    await waitFor(() =>
      expect(within(dialog).getByText('Se conserva').closest('[data-role]')?.textContent).toContain(
        'Daniela Cárdenas',
      ),
    )

    await user.click(within(dialog).getByRole('checkbox'))
    expect(submit).toHaveProperty('disabled', false)
    // Tras unir, la vista previa NO se vuelve a pedir (el otro ya no existe: daría 404).
    let previews = 0
    server.events.on('request:start', ({ request }) => {
      if (request.url.endsWith('/merge/preview')) previews++
    })
    await user.click(submit)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(bodies).toEqual([{ id: a.id, sourceLeadId: b.id, confirm: true }])
    await new Promise((r) => setTimeout(r, 50))
    expect(previews).toBe(0)
    server.events.removeAllListeners()
  })
})
