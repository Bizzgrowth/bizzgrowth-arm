import type { AppointmentItem, AppointmentStatus, UserRole } from '@inmobiliaria/contracts'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/lib/query-keys'
import { AppointmentActions } from '../../../src/features/appointments/components/appointment-actions'
import { actionsFor } from '../../../src/features/appointments/status'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

const ID = '00000000-0000-4000-8000-000000000101'

function appointment(status: AppointmentStatus): AppointmentItem {
  return {
    id: ID,
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    propertyId: null,
    scheduledAt: '2030-01-10T15:00:00.000Z',
    durationMinutes: 60,
    status,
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
    property: null,
    assignedUser: null,
    propertyUnavailable: false,
  }
}

async function renderActions(role: UserRole, status: AppointmentStatus, phone?: string | null) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession(role))
  const item = appointment(status)
  if (phone !== undefined) item.lead.phone = phone
  queryClient.setQueryData(queryKeys.appointments.detail(ID), item)
  const utils = await renderWithRouter(<AppointmentActions appointment={item} />, {
    queryClient,
  })
  return { ...utils, queryClient }
}

afterEach(() => vi.unstubAllGlobals())

describe('máquina de estados', () => {
  it('solo ofrece transiciones válidas', () => {
    expect(actionsFor('scheduled')).toEqual(['confirm', 'complete', 'no_show', 'cancel', 'edit'])
    expect(actionsFor('pending_approval')).toEqual(['confirm', 'approval', 'cancel', 'edit'])
    expect(actionsFor('confirmed')).toEqual(['complete', 'no_show', 'cancel', 'edit'])
    expect(actionsFor('completed')).toEqual([])
    expect(actionsFor('cancelled')).toEqual([])
    expect(actionsFor('no_show')).toEqual([])
  })
})

describe('<AppointmentActions /> por permiso y estado', () => {
  it('solo lectura no ve ninguna acción', async () => {
    await renderActions('read_only', 'scheduled')
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('un agente ve confirmar y cancelar en una cita agendada', async () => {
    await renderActions('agent', 'scheduled')
    expect(screen.getByRole('button', { name: /confirmar/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /cancelar/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /editar/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /registrar aprobación/i })).toBeNull()
  })

  it('una cita realizada no tiene acciones', async () => {
    await renderActions('admin', 'completed')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('pendiente de aprobación permite registrar la decisión del propietario', async () => {
    await renderActions('agent', 'pending_approval')
    expect(screen.getByRole('button', { name: /registrar aprobación/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /registrar rechazo/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /marcar realizada/i })).toBeNull()
  })

  it('confirmar actualiza la cita de forma optimista y revierte si la API falla', async () => {
    let reject: (r: Response) => void = () => {}
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          reject = resolve
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { queryClient } = await renderActions('agent', 'scheduled')

    await userEvent.click(screen.getByRole('button', { name: /confirmar/i }))
    await waitFor(() =>
      expect(
        queryClient.getQueryData<AppointmentItem>(queryKeys.appointments.detail(ID))?.status,
      ).toBe('confirmed'),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`/v1/appointments/${ID}/confirm`),
      expect.objectContaining({ method: 'POST' }),
    )

    reject(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'INVALID_STATE', message: 'La cita ya está cancelada' },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    await waitFor(() =>
      expect(
        queryClient.getQueryData<AppointmentItem>(queryKeys.appointments.detail(ID))?.status,
      ).toBe('scheduled'),
    )
  })

  it('sin celular, confirmar advierte primero y no bloquea', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await renderActions('agent', 'scheduled', null)
    await userEvent.click(screen.getByRole('button', { name: /confirmar/i }))
    expect(await screen.findByText(/no tiene celular guardado/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /confirmar igual/i }))
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/v1/appointments/${ID}/confirm`),
        expect.objectContaining({ method: 'POST' }),
      ),
    )
  })

  it('con celular, confirmar va directo (sin diálogo)', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await renderActions('agent', 'scheduled')
    await userEvent.click(screen.getByRole('button', { name: /confirmar/i }))
    expect(screen.queryByText(/no tiene celular guardado/i)).toBeNull()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })
})
