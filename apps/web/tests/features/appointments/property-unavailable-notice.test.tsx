import type { AppointmentItem, Paginated, UserRole } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import {
  PropertyAffectedAppointments,
  PropertyUnavailableNotice,
} from '../../../src/features/appointments/components/property-unavailable-notice'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

const ID = '00000000-0000-4000-8000-000000000201'
const PROP = '00000000-0000-4000-8000-000000000301'

function appointment(over: Partial<AppointmentItem> = {}): AppointmentItem {
  return {
    id: ID,
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    propertyId: PROP,
    scheduledAt: '2030-01-10T15:00:00.000Z',
    durationMinutes: 60,
    status: 'scheduled',
    assignedTo: null,
    notes: null,
    reminder24hSent: false,
    reminder1hSent: false,
    ownerNotifiedAt: null,
    createdAt: '2029-12-01T15:00:00.000Z',
    updatedAt: '2029-12-01T15:00:00.000Z',
    lead: {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Daniela',
      phone: '+573001112233',
      channel: 'whatsapp',
      avatarUrl: null,
    },
    property: {
      id: PROP,
      title: 'Apto Laureles',
      address: null,
      propertyCode: 'P-1',
      coverImage: null,
      status: 'sold',
    },
    assignedUser: null,
    propertyUnavailable: true,
    ...over,
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

async function renderNotice(role: UserRole, a: AppointmentItem) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  queryClient.setQueryData(queryKeys.appointments.detail(a.id), a)
  return renderWithRouter(<PropertyUnavailableNotice appointment={a} />, { queryClient })
}

describe('<PropertyUnavailableNotice />', () => {
  it('muestra el aviso con el estado de la propiedad y las acciones rápidas', async () => {
    await renderNotice('agent', appointment())
    expect(screen.getByText('La propiedad ya no está disponible')).toBeTruthy()
    expect(screen.getByText(/está vendida/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /reprogramar/i }).getAttribute('href')).toContain(
      `/appointments/${ID}/edit`,
    )
    expect(screen.getByRole('button', { name: /cancelar y avisar/i })).toBeTruthy()
  })

  it('sin aviso si la propiedad volvió a activa (propertyUnavailable=false)', async () => {
    await renderNotice('agent', appointment({ propertyUnavailable: false }))
    expect(screen.queryByText('La propiedad ya no está disponible')).toBeNull()
  })

  it('solo lectura ve el aviso pero no las acciones', async () => {
    await renderNotice('read_only', appointment())
    expect(screen.getByText('La propiedad ya no está disponible')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link', { name: /reprogramar/i })).toBeNull()
  })

  it('cancelar envía el motivo prellenado y notify=true (mensaje al cliente)', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        success: true,
        data: appointment({ status: 'cancelled', propertyUnavailable: false }),
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await renderNotice('agent', appointment())
    await userEvent.click(screen.getByRole('button', { name: /cancelar y avisar/i }))
    const dialog = await screen.findByRole('dialog')
    expect((dialog.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'La propiedad ya no está disponible',
    )
    const confirm = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Cancelar y avisar',
    )
    if (!confirm) throw new Error('sin botón de confirmar')
    await userEvent.click(confirm)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain(`/v1/appointments/${ID}/cancel`)
    expect(JSON.parse(String(init.body))).toEqual({
      reason: 'La propiedad ya no está disponible',
      notify: true,
    })
  })
})

describe('<PropertyAffectedAppointments /> (ficha de la propiedad)', () => {
  it('lista las visitas afectadas de una propiedad vendida', async () => {
    const page: Paginated<AppointmentItem> = {
      items: [
        appointment(),
        appointment({ id: `${ID.slice(0, -1)}2`, propertyUnavailable: false }),
      ],
      total: 2,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    }
    const fetchMock = vi.fn(async () => json({ success: true, data: page }))
    vi.stubGlobal('fetch', fetchMock)
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(
      <PropertyAffectedAppointments property={{ id: PROP, status: 'sold', title: 'Apto' }} />,
      { queryClient },
    )
    expect(await screen.findByText('La propiedad ya no está disponible')).toBeTruthy()
    expect(screen.getByText(/1 visita futura que no se canceló sola/)).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /reprogramar/i })).toHaveLength(1)
    const url = String((fetchMock.mock.calls[0] as unknown as [string])[0])
    expect(url).toContain(`propertyId=${PROP}`)
    expect(decodeURIComponent(url)).toContain('status=scheduled,confirmed,pending_approval')
  })

  it('propiedad activa: no consulta ni muestra nada', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.session, makeSession('admin'))
    await renderWithRouter(
      <PropertyAffectedAppointments property={{ id: PROP, status: 'active', title: 'Apto' }} />,
      { queryClient },
    )
    expect(screen.queryByText('La propiedad ya no está disponible')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
