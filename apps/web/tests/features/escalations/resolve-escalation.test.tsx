import type { EscalationListItem } from '@inmobiliaria/contracts'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { ResolveChatDialog } from '../../../src/features/escalations/components/resolve-dialogs'
import { useEscalationRowActions } from '../../../src/features/escalations/use-escalation-row-actions'
import { createTestQueryClient, makeSession } from '../../support/utils'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * «Marcar como resuelta»: el menú de la fila (tres vías, una sola fuente) lo ofrece con la
 * misma regla que la API y el diálogo del chat resuelve SIN nota y, si se pide, reactiva el
 * Empleado IA en la misma petición.
 */

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }),
}))
afterEach(() => vi.unstubAllGlobals())

const item = (over: Partial<EscalationListItem>): EscalationListItem =>
  ({
    id: '11111111-1111-4111-8111-111111111111',
    status: 'open',
    assignedTo: null,
    lead: null,
    property: null,
    ...over,
  }) as EscalationListItem

function menu(role: 'admin' | 'agent' | 'read_only', it_: EscalationListItem) {
  const qc = createTestQueryClient()
  qc.setQueryData(queryKeys.session, makeSession(role))
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useEscalationRowActions(it_, { onResolve: () => {} }), {
    wrapper,
  })
  return result.current.map((e) => e.id)
}

describe('«Marcar como resuelta» en el menú de la fila', () => {
  it('abierta o en gestión: quien gestiona escalaciones la ve; solo lectura y cerradas, no', () => {
    expect(menu('agent', item({ status: 'open' }))).toContain('resolve')
    expect(menu('admin', item({ status: 'in_progress', assignedTo: 'otro' }))).toContain('resolve')
    expect(menu('agent', item({ status: 'in_progress', assignedTo: 'otro' }))).not.toContain(
      'resolve',
    )
    expect(menu('read_only', item({ status: 'open' }))).not.toContain('resolve')
    expect(menu('admin', item({ status: 'resolved' }))).not.toContain('resolve')
  })
})

describe('diálogo de resolver desde el chat', () => {
  it('resuelve sin nota y reactiva el Empleado IA en la misma petición', async () => {
    const { calls } = stubApi({
      'GET /v1/escalations': () => ({
        body: {
          items: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              tenantId: '55555555-5555-4555-8555-555555555555',
              ticketNumber: 'ESC-1',
              status: 'open',
              priority: 'normal',
              reason: 'user_request',
              reasonDetail: null,
              problemCategory: null,
              origin: 'automatic',
              reporterName: null,
              leadId: '33333333-3333-4333-8333-333333333333',
              propertyId: null,
              conversationId: null,
              providerId: null,
              assignedTo: null,
              assignedAt: null,
              resolvedAt: null,
              closedAt: null,
              resolutionNotes: null,
              createdAt: '2026-11-30T10:00:00.000Z',
              updatedAt: '2026-11-30T10:00:00.000Z',
              lead: null,
              property: null,
              assignedUser: null,
              attachmentsCount: 0,
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
        },
      }),
      'POST /v1/escalations/:id/resolve': () => ({ body: {} }),
    })
    renderWithSession(
      <ResolveChatDialog
        leadId="33333333-3333-4333-8333-333333333333"
        conversationId="44444444-4444-4444-8444-444444444444"
        botPaused
        open
        onOpenChange={() => {}}
      />,
    )
    const submit = await screen.findByRole('button', { name: 'Marcar como resuelta' })
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(submit)
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/resolve'))).toBe(true),
    )
    const post = calls.find((c) => c.method === 'POST')
    expect(post?.path).toBe('/v1/escalations/22222222-2222-4222-8222-222222222222/resolve')
    expect(post?.body).toEqual({ unpauseBot: true })
  })
})
