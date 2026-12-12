import type { AppointmentItem, AppointmentStatus, UserRole } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppointmentList } from '../../../src/features/appointments/components/appointment-list'
import { bothMenus, renderWithRoutes } from '../../support/row-menus'

/*
 * «⋯» y clic derecho en el listado de Citas: mismas opciones por las dos vías, según el
 * estado de la cita (máquina de estados) y el rol (appointments:write).
 */

const ID = '00000000-0000-4000-8000-000000000125'
const appointment = (status: AppointmentStatus): AppointmentItem => ({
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
})

const PATHS = ['/appointments/$id', '/appointments/$id/edit']
const rowOf = () => screen.getByRole('article')

async function menus(role: UserRole, status: AppointmentStatus) {
  await renderWithRoutes(role, <AppointmentList items={[appointment(status)]} />, PATHS)
  return bothMenus('Acciones de la cita con Daniela', rowOf)
}

describe('Citas: mismas opciones en el «⋯» y el clic derecho', () => {
  it('administrador y asesor: cita agendada con todas las transiciones válidas', async () => {
    for (const role of ['admin', 'agent'] as const) {
      const { dots, context } = await menus(role, 'scheduled')
      expect(context).toEqual(dots)
      expect(context).toEqual([
        'Abrir en otra pestaña',
        'Confirmar',
        'Marcar realizada',
        'No asistió',
        'Editar o reprogramar',
        'Cancelar cita',
      ])
    }
  })

  it('pendiente de aprobación: ofrece registrar la decisión del propietario', async () => {
    const { context } = await menus('admin', 'pending_approval')
    expect(context).toContain('Registrar aprobación')
    expect(context).toContain('Registrar rechazo')
    expect(context).not.toContain('Marcar realizada')
  })

  it('cita terminada: solo abrir en otra pestaña', async () => {
    const { dots, context } = await menus('admin', 'completed')
    expect(context).toEqual(['Abrir en otra pestaña'])
    expect(dots).toEqual(context)
  })

  it('solo lectura: solo abrir en otra pestaña', async () => {
    const { dots, context } = await menus('read_only', 'scheduled')
    expect(context).toEqual(['Abrir en otra pestaña'])
    expect(dots).toEqual(context)
  })
})
