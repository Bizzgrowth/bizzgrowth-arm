import type { EscalationListItem, RealtimeEvent } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { EscalationsPage } from '../../../src/features/escalations/escalations-page'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

const mocks = vi.hoisted(() => ({ info: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: mocks.info, warning: mocks.warning }),
}))

/** EventSource falso: permite emitir eventos SSE desde la prueba. */
class FakeEventSource {
  static instances: FakeEventSource[] = []
  static readonly CLOSED = 2
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private listeners = new Map<string, ((e: MessageEvent<string>) => void)[]>()
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
    queueMicrotask(() => this.onopen?.())
  }
  addEventListener(name: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn])
  }
  removeEventListener(name: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(
      name,
      (this.listeners.get(name) ?? []).filter((f) => f !== fn),
    )
  }
  close() {
    this.readyState = 2
  }
  emit(name: string, data: unknown) {
    const event = new MessageEvent(name, { data: JSON.stringify(data), lastEventId: 'evt-1' })
    for (const fn of this.listeners.get(name) ?? []) fn(event)
  }
}

const TENANT = '6f1c2a4e-3b7d-4c2a-9e51-0a7d5c3b2e10'

function item(id: string, ticket: string, reason: string): EscalationListItem {
  const now = new Date().toISOString()
  return {
    id,
    tenantId: TENANT,
    ticketNumber: ticket,
    leadId: null,
    conversationId: null,
    propertyId: null,
    providerId: null,
    reason,
    reasonDetail: null,
    problemCategory: null,
    priority: 'high',
    status: 'open',
    origin: 'automatic',
    reporterName: null,
    assignedTo: null,
    assignedAt: null,
    resolvedAt: null,
    closedAt: null,
    resolutionNotes: null,
    createdAt: now,
    updatedAt: now,
    lead: null,
    property: null,
    assignedUser: null,
    attachmentsCount: 0,
  }
}

const OLD = item('11111111-1111-4111-8111-111111111111', 'ESC-00001', 'Fuga de agua en el baño')
const NEW = item('22222222-2222-4222-8222-222222222222', 'ESC-00002', 'Sin agua caliente')

let rows: EscalationListItem[] = [OLD]

function respond(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  rows = [OLD]
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/v1/users')) {
        return respond({ items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 })
      }
      const status = url.searchParams.get('status')
      const list = rows.filter((r) => !status || r.status === status)
      return respond({ items: list, total: list.length, page: 1, pageSize: 20, totalPages: 1 })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Escalaciones en tiempo real', () => {
  it('inserta la escalación nueva al recibir escalation.created y muestra un toast', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('agent'))
    await renderWithRouter(
      <EscalationsPage search={{ status: 'open' }} onSearchChange={vi.fn()} />,
      {
        queryClient,
      },
    )

    expect(await screen.findByText('Fuga de agua en el baño')).toBeTruthy()
    expect(screen.queryByText('Sin agua caliente')).toBeNull()
    await waitFor(() => expect(screen.getByText('En vivo')).toBeTruthy())

    // Llega el evento SSE y la API ya devuelve la nueva escalación.
    rows = [NEW, OLD]
    const event: RealtimeEvent = {
      id: '33333333-3333-4333-8333-333333333333',
      type: 'escalation.created',
      tenantId: TENANT,
      at: new Date().toISOString(),
      data: {
        id: NEW.id,
        ticketNumber: 'ESC-00002',
        priority: 'high',
        reason: 'Sin agua caliente',
        leadId: null,
      },
    }
    const source = FakeEventSource.instances.at(-1)
    expect(source?.url).toContain('/v1/events')
    source?.emit('escalation.created', event)

    expect(await screen.findByText('Sin agua caliente')).toBeTruthy()
    // Se resalta como nueva y se notifica.
    expect(screen.getByText('Nueva')).toBeTruthy()
    expect(mocks.warning).toHaveBeenCalledWith(
      'Nueva escalación ESC-00002',
      expect.objectContaining({ action: expect.objectContaining({ label: 'Ver' }) }),
    )
  })

  it('ignora eventos con formato inválido sin romper la lista', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(
      <EscalationsPage search={{ status: 'open' }} onSearchChange={vi.fn()} />,
      {
        queryClient,
      },
    )
    expect(await screen.findByText('Fuga de agua en el baño')).toBeTruthy()
    FakeEventSource.instances.at(-1)?.emit('escalation.created', { foo: 'bar' })
    await waitFor(() => expect(screen.getByText('Fuga de agua en el baño')).toBeTruthy())
    expect(mocks.warning).not.toHaveBeenCalled()
    expect(mocks.info).not.toHaveBeenCalled()
  })
})

describe('Escalaciones: pestaña "Todas"', () => {
  const RESOLVED: EscalationListItem = {
    ...item('44444444-4444-4444-8444-444444444444', 'ESC-00003', 'Llave del lavaplatos'),
    status: 'resolved',
  }

  it('sin estado en la URL lista todas, con conteo total y por estado', async () => {
    rows = [OLD, RESOLVED]
    const onSearchChange = vi.fn()
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(<EscalationsPage search={{}} onSearchChange={onSearchChange} />, {
      queryClient,
    })

    expect(await screen.findByText('Fuga de agua en el baño')).toBeTruthy()
    expect(screen.getByText('Llave del lavaplatos')).toBeTruthy()
    // En "Todas" cada fila muestra su estado.
    expect(screen.getByText('Resuelta')).toBeTruthy()

    const chips = screen.getByRole('radiogroup', { name: 'Filtrar por estado' })
    const all = within(chips).getByRole('radio', { name: /Todas/ })
    expect(all.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(all.textContent).toContain('2'))
    await waitFor(() =>
      expect(within(chips).getByRole('radio', { name: /Abiertas/ }).textContent).toContain('1'),
    )
    expect(within(chips).getByRole('radio', { name: /Cerradas/ }).textContent).toContain('0')

    // El listado de "Todas" se pide sin `status`.
    const calls = vi.mocked(fetch).mock.calls.map(([u]) => new URL(String(u), 'http://localhost'))
    expect(
      calls.some(
        (u) =>
          u.pathname.endsWith('/v1/escalations') &&
          u.searchParams.get('pageSize') === '20' &&
          !u.searchParams.has('status'),
      ),
    ).toBe(true)

    const user = userEvent.setup()
    await user.click(within(chips).getByRole('radio', { name: /Resueltas/ }))
    expect(onSearchChange).toHaveBeenLastCalledWith({ status: 'resolved', page: undefined })
  })

  it('volver a "Todas" quita el estado de la URL', async () => {
    rows = [OLD]
    const onSearchChange = vi.fn()
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(
      <EscalationsPage search={{ status: 'open' }} onSearchChange={onSearchChange} />,
      { queryClient },
    )
    const chips = await screen.findByRole('radiogroup', { name: 'Filtrar por estado' })
    const user = userEvent.setup()
    await user.click(within(chips).getByRole('radio', { name: /Todas/ }))
    expect(onSearchChange).toHaveBeenLastCalledWith({ status: undefined, page: undefined })
  })
})
