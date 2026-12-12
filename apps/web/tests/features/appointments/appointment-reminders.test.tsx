import type { AppointmentReminders as Plan } from '@inmobiliaria/contracts'
import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppointmentReminders } from '@/features/appointments/components/appointment-reminders'
import { appointmentRemindersQuery } from '@/features/appointments/queries'
import { remindersSummary, reminderWhen } from '@/features/appointments/reminder-text'
import { queryKeys } from '@/lib/query-keys'
import { createTestQueryClient, makeSession, renderWithRouter } from '../../support/utils'

/*
 * La cita muestra su plan de recordatorios (el mismo que recibió el Empleado IA): cuándo
 * sale cada uno, cuál pide SÍ/NO y, si se omite, por qué.
 */

const ID = '00000000-0000-4000-8000-000000000201'
// Domingo 29 de noviembre de 2026, 5:40 a. m. en Bogotá (caso real).
const NOW = new Date('2026-11-29T05:40:00-05:00')

const REAL_CASE: Plan = {
  active: true,
  pendingApproval: false,
  first: { status: 'too_close', at: null, hoursBefore: 24, confirmation: false },
  final: {
    status: 'planned',
    at: '2026-11-30T12:00:00.000Z', // lunes 7:00 a. m.
    hoursBefore: 2,
    confirmation: true,
  },
}
const BOTH: Plan = {
  active: true,
  pendingApproval: false,
  first: {
    status: 'planned',
    at: '2026-11-29T23:00:00.000Z',
    hoursBefore: 24,
    confirmation: true,
  },
  final: { status: 'planned', at: '2026-11-30T21:00:00.000Z', hoursBefore: 2, confirmation: false },
}

function renderPlan(plan: Plan) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.session, makeSession('agent'))
  queryClient.setQueryData(appointmentRemindersQuery(ID).queryKey, plan)
  return renderWithRouter(<AppointmentReminders appointmentId={ID} />, { queryClient })
}

describe('textos del plan', () => {
  it('hoy / mañana / otro día en la zona de la inmobiliaria', () => {
    expect(reminderWhen('2026-11-29T23:00:00.000Z', NOW)).toBe('hoy 6:00 p. m.')
    expect(reminderWhen('2026-11-30T12:00:00.000Z', NOW)).toBe('mañana 7:00 a. m.')
    expect(reminderWhen('2026-12-05T19:59:00.000Z', NOW)).toBe('5 de dic, antes de las 3:00 p. m.')
  })

  it('resumen: «confirmación hoy 6:00 p. m. · final mañana 4:00 p. m.» u omitido por cercanía', () => {
    expect(remindersSummary(BOTH, NOW)).toBe(
      'confirmación hoy 6:00 p. m. · final mañana 4:00 p. m.',
    )
    expect(remindersSummary(REAL_CASE, NOW)).toBe(
      'primero omitido: agendada muy cerca · confirmación mañana 7:00 a. m.',
    )
    const off: Plan = {
      ...BOTH,
      first: { ...BOTH.first, status: 'off', at: null, confirmation: false },
      final: { ...BOTH.final, status: 'off', at: null },
    }
    expect(remindersSummary(off, NOW)).toBe('sin recordatorios automáticos')
  })

  it('no salió a tiempo (envío atrasado) y el cliente ya dijo que no asiste', () => {
    const missed: Plan = {
      ...REAL_CASE,
      first: { ...REAL_CASE.first, status: 'off' },
      final: { ...REAL_CASE.final, status: 'missed', at: null },
    }
    expect(remindersSummary(missed, NOW)).toBe('final omitido: no salió a tiempo (envío atrasado)')
    const declined: Plan = { ...missed, final: { ...missed.final, status: 'declined' } }
    expect(remindersSummary(declined, NOW)).toBe('final omitido: el cliente dijo que no asiste')
    // Eligió «Reprogramar» en la confirmación.
    const moved: Plan = { ...missed, final: { ...missed.final, status: 'reschedule' } }
    expect(remindersSummary(moved, NOW)).toBe('final omitido: el cliente pidió reprogramar')
  })
})

describe('<AppointmentReminders />', () => {
  it('caso real: primero omitido y el final con SÍ/NO', async () => {
    renderPlan(REAL_CASE)
    const card = await screen.findByTestId('appointment-reminders')
    expect(card.textContent).toContain('Recordatorios')
    expect(screen.getByText('Omitido: agendada muy cerca')).toBeTruthy()
    expect(screen.getByText('24 h antes de la visita')).toBeTruthy()
    expect(screen.getByText('2 h antes de la visita')).toBeTruthy()
    expect(screen.getAllByText('Pide SÍ/NO')).toHaveLength(1)
    expect(card.textContent).toMatch(/Primero omitido: agendada muy cerca · confirmación/)
  })

  it('lo enviado se marca como enviado; una cita cerrada sin envíos no muestra la tarjeta', async () => {
    renderPlan({ ...BOTH, first: { ...BOTH.first, status: 'sent' } })
    expect((await screen.findByText(/^Enviado /)).textContent).toMatch(/^Enviado /)
  })

  it('cita cancelada sin nada enviado: sin tarjeta', () => {
    renderPlan({ ...BOTH, active: false })
    expect(screen.queryByTestId('appointment-reminders')).toBeNull()
  })

  it('pendiente de aprobación: lo aclara en el resumen', async () => {
    renderPlan({ ...BOTH, pendingApproval: true })
    expect((await screen.findByTestId('appointment-reminders')).textContent).toContain(
      'Si el propietario aprueba: confirmación',
    )
  })
})
