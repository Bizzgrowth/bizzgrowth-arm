import type { SurveyReports } from '@inmobiliaria/contracts'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SurveySummary } from '../../../src/features/dashboard/components/survey-summary'

/*
 * Satisfacción de las visitas en los reportes: promedio, rankings por asesor e inmueble y
 * últimos comentarios; vacío dice dónde se activa. Pinta solo lo que manda la API (rol).
 */

const full: SurveyReports = {
  sent: 15,
  answered: 12,
  average: 4.56,
  comments: [{ rating: 5, comment: 'Muy puntual' }],
  byAdvisor: [
    { id: '0b8a8a4e-0000-4000-8000-0000000000a1', name: 'Ana Asesora', answered: 7, average: 4.8 },
  ],
  byProperty: [
    { id: '0b8a8a4e-0000-4000-8000-0000000000b1', name: 'Apto Chapinero', answered: 1, average: 4 },
  ],
}

describe('Satisfacción de las visitas', () => {
  it('promedio con un decimal, rankings y comentarios', () => {
    render(<SurveySummary surveys={full} />)
    expect(screen.getByText('12 de 15 clientes calificaron su visita')).toBeTruthy()
    expect(screen.getByText('4,6')).toBeTruthy()
    const advisors = screen.getByRole('region', { name: 'Por asesor' })
    expect(within(advisors).getByText('Ana Asesora')).toBeTruthy()
    expect(within(advisors).getByText('7 respuestas')).toBeTruthy()
    const props = screen.getByRole('region', { name: 'Por inmueble' })
    expect(within(props).getByText('1 respuesta')).toBeTruthy()
    expect(screen.getByText('Muy puntual')).toBeTruthy()
  })

  it('sin encuestas: dice dónde se activan y no pinta rankings', () => {
    render(
      <SurveySummary
        surveys={{
          sent: 0,
          answered: 0,
          average: null,
          comments: [],
          byAdvisor: [],
          byProperty: [],
        }}
      />,
    )
    expect(screen.getByText(/Se activan en Empleado IA › Automatizaciones/)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Por asesor' })).toBeNull()
  })

  it('solo lectura (solo totales): promedio sin nombres ni comentarios', () => {
    render(<SurveySummary surveys={{ ...full, comments: [], byAdvisor: [], byProperty: [] }} />)
    expect(screen.getByText('4,6')).toBeTruthy()
    expect(screen.queryByText('Ana Asesora')).toBeNull()
    expect(screen.queryByText('Muy puntual')).toBeNull()
  })
})
