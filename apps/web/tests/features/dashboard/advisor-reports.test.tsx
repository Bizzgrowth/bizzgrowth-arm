import type { AdvisorReportRow, DashboardReports } from '@inmobiliaria/contracts'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdvisorReports, {
  formatResponse,
} from '../../../src/features/dashboard/components/advisor-reports'
import { renderWithSession, stubApi } from '../settings/test-helpers'

/*
 * Reportes por asesor y período: el panel pinta lo que manda la API según el rol
 * (`visibility`), cambia de período y formatea los tiempos de respuesta.
 */

afterEach(() => vi.unstubAllGlobals())

const row = (over: Partial<AdvisorReportRow>): AdvisorReportRow => ({
  userId: '0b8a8a4e-0000-4000-8000-0000000000a1',
  fullName: 'Ana Asesora',
  avatarUrl: null,
  leadsAttended: 12,
  repliesSent: 40,
  appointmentsScheduled: 5,
  appointmentsCompleted: 3,
  appointmentsNoShow: 1,
  medianResponseMinutes: 15,
  responseCount: 30,
  ...over,
})

const report = (over: Partial<DashboardReports> = {}): DashboardReports => ({
  generatedAt: '2026-11-30T15:00:00.000Z',
  timezone: 'America/Bogota',
  period: 'last_30d',
  from: '2026-11-01T05:00:00.000Z',
  to: '2026-12-01T05:00:00.000Z',
  visibility: 'team',
  totals: {
    leadsAttended: 20,
    repliesSent: 70,
    appointmentsScheduled: 9,
    appointmentsCompleted: 6,
    appointmentsNoShow: 2,
    medianResponseMinutes: 22,
    responseCount: 55,
  },
  advisors: [
    row({}),
    row({
      userId: '0b8a8a4e-0000-4000-8000-0000000000a2',
      fullName: 'Beto Asesor',
      leadsAttended: 8,
      medianResponseMinutes: 95,
    }),
  ],
  surveys: { sent: 0, answered: 0, average: null, comments: [], byAdvisor: [], byProperty: [] },
  ...over,
})

function setup(data: DashboardReports) {
  const periods: string[] = []
  stubApi({
    'GET /v1/dashboard/reports': (c) => {
      periods.push(c.query.period ?? '')
      return {
        body: { ...data, period: (c.query.period ?? 'last_30d') as DashboardReports['period'] },
      }
    },
  })
  renderWithSession(<AdvisorReports />)
  return periods
}

describe('formato del tiempo de respuesta', () => {
  it('minutos, horas, días y vacío', () => {
    expect(formatResponse(null)).toBe('—')
    expect(formatResponse(0.4)).toBe('< 1 min')
    expect(formatResponse(15)).toBe('15 min')
    expect(formatResponse(95)).toBe('1 h 35 min')
    expect(formatResponse(120)).toBe('2 h')
    expect(formatResponse(60 * 26)).toBe('1 d 2 h')
    expect(formatResponse(60 * 48)).toBe('2 d')
  })
})

describe('Reportes por asesor', () => {
  it('administrador: totales del equipo y una fila por asesor', async () => {
    setup(report())
    expect(await screen.findByRole('heading', { name: 'Reportes por asesor' })).toBeTruthy()
    // Ancho y angosto se pintan a la vez (se alternan por CSS): se mira la tabla.
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByText('Ana Asesora')).toBeTruthy()
    expect(within(rows[0] as HTMLElement).getByText('15 min')).toBeTruthy()
    expect(within(rows[1] as HTMLElement).getByText('1 h 35 min')).toBeTruthy()
    expect(screen.getAllByText('Respuesta típica', { selector: 'dt' }).length).toBeGreaterThan(0)
    expect(screen.getByText('55 respuestas')).toBeTruthy()
  })

  it('asesor: título propio y solo su fila', async () => {
    setup(report({ visibility: 'own', advisors: [row({})] }))
    expect(await screen.findByRole('heading', { name: 'Mi desempeño' })).toBeTruthy()
    expect(screen.queryByText('Beto Asesor')).toBeNull()
  })

  it('solo lectura: únicamente los totales, sin nombres ni tabla', async () => {
    setup(report({ visibility: 'totals', advisors: [] }))
    expect(await screen.findByRole('heading', { name: 'Reportes del equipo' })).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Ana Asesora')).toBeNull()
    expect(screen.getByText('Leads atendidos', { selector: 'dt' })).toBeTruthy()
  })

  it('sin actividad: lo dice en vez de mostrar una tabla vacía', async () => {
    setup(report({ advisors: [] }))
    expect(await screen.findByText('Ningún asesor tuvo actividad en este período.')).toBeTruthy()
  })

  it('el selector pide el período elegido a la API', async () => {
    const periods = setup(report())
    await screen.findByRole('table')
    expect(periods).toEqual(['last_30d'])
    await userEvent.click(screen.getByRole('combobox', { name: 'Período del reporte' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Últimos 7 días' }))
    await waitFor(() => expect(periods).toContain('last_7d'))
  })
})
