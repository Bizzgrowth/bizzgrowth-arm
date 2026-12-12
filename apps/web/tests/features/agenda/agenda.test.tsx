import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { AgendaDayCard } from '../../../src/features/agenda/components/agenda-day-card'
import { WeekEditor } from '../../../src/features/agenda/components/week-editor'
import { summarizeWeek, teamWeek } from '../../../src/features/agenda/format'
import { NoShowBadge } from '../../../src/features/leads/components/lead-review-badges'
import {
  draftToSlots,
  slotsToDraft,
  validateWeek,
  type WeekDraft,
} from '../../../src/features/owners/availability'

/*
 * Piezas de la agenda configurable en el panel: resumen legible de un horario, el editor
 * semanal compartido (propietario, asesor, inmueble), la tarjeta de un día de la vista combinada
 * y la insignia de inasistencias del lead.
 */

describe('summarizeWeek', () => {
  it('agrupa días seguidos con las mismas franjas (lunes → domingo)', () => {
    expect(
      summarizeWeek(teamWeek({ days: [1, 2, 3, 4, 5, 6], start: '08:00', end: '18:00' })),
    ).toEqual(['Lun a sáb · 8:00 a. m. – 6:00 p. m.'])
    expect(
      summarizeWeek([
        { dayOfWeek: 4, startTime: '10:00', endTime: '13:00' },
        { dayOfWeek: 6, startTime: '10:00', endTime: '13:00' },
        { dayOfWeek: 0, startTime: '09:00', endTime: '12:00' },
      ]),
    ).toEqual([
      'Jue · 10:00 a. m. – 1:00 p. m.',
      'Sáb · 10:00 a. m. – 1:00 p. m.',
      'Dom · 9:00 a. m. – 12:00 p. m.',
    ])
    expect(summarizeWeek([], 'Ningún día')).toEqual(['Ningún día'])
  })
})

function Harness({ initial }: { initial: WeekDraft }) {
  const [week, setWeek] = useState(initial)
  return (
    <>
      <WeekEditor week={week} onChange={setWeek} errors={validateWeek(week)} />
      <output data-testid="slots">{JSON.stringify(draftToSlots(week))}</output>
    </>
  )
}

describe('WeekEditor', () => {
  it('agrega una franja, la copia a días hábiles y marca los cruces', async () => {
    const user = userEvent.setup()
    render(
      <Harness initial={slotsToDraft([{ dayOfWeek: 1, startTime: '09:00', endTime: '12:00' }])} />,
    )
    await user.click(screen.getByRole('button', { name: 'Copiar a días hábiles' }))
    const slots = JSON.parse(screen.getByTestId('slots').textContent ?? '[]') as unknown[]
    expect(slots).toHaveLength(5)
    await user.click(screen.getByRole('button', { name: 'Agregar franja el Martes' }))
    expect(JSON.parse(screen.getByTestId('slots').textContent ?? '[]')).toHaveLength(6)
    expect(
      validateWeek(
        slotsToDraft([
          { dayOfWeek: 2, startTime: '09:00', endTime: '12:00' },
          { dayOfWeek: 2, startTime: '11:00', endTime: '13:00' },
        ]),
      ),
    ).not.toEqual({})
  })
})

describe('AgendaDayCard', () => {
  it('muestra el horario efectivo y las horas que ofrecería el asistente', () => {
    render(
      <ul>
        <AgendaDayCard
          day={{
            date: '2026-12-05',
            dayOfWeek: 6,
            status: 'open',
            holiday: false,
            special: {
              date: '2026-12-05',
              kind: 'open',
              startTime: '10:00',
              endTime: '12:00',
              note: 'Feria',
              isActive: true,
            },
            windows: [{ start: '10:00', end: '12:00' }],
            free: ['10:00', '10:30', '11:00'],
            taken: 0,
            missing: [],
          }}
        />
      </ul>,
    )
    expect(screen.getByText('Con cupos')).toBeTruthy()
    expect(screen.getByText(/Apertura especial · Feria/)).toBeTruthy()
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(3)
  })

  it('día cerrado por fecha especial', () => {
    render(
      <ul>
        <AgendaDayCard
          day={{
            date: '2026-12-24',
            dayOfWeek: 4,
            status: 'closed_special',
            holiday: false,
            special: {
              date: '2026-12-24',
              kind: 'closed',
              startTime: null,
              endTime: null,
              note: 'Nochebuena',
              isActive: true,
            },
            windows: [],
            free: [],
            taken: 0,
            missing: [],
          }}
        />
      </ul>,
    )
    expect(screen.getByText('Cerrado')).toBeTruthy()
    expect(screen.getByText(/Fecha especial: cerrado · Nochebuena/)).toBeTruthy()
  })
})

describe('NoShowBadge', () => {
  it('solo aparece al llegar al tope del nodo Recordatorios', () => {
    const { rerender } = render(<NoShowBadge lead={{ noShowCount: 1, noShowAlert: false }} />)
    expect(screen.queryByText(/inasistencias/)).toBeNull()
    rerender(<NoShowBadge lead={{ noShowCount: 2, noShowAlert: true }} />)
    expect(screen.getByText('2 inasistencias')).toBeTruthy()
  })
})
