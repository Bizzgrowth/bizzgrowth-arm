import {
  type AdvisorReportRow,
  DASHBOARD_REPORT_PERIODS,
  type DashboardReportMetrics,
  type DashboardReportPeriod,
  type DashboardReports,
  dashboardReportsQuerySchema,
  type SurveyReports,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { apiError, json, mockSessionUser, v1 } from './shared-b'
import { mockUsers } from './users'

/*
 * Reportes por asesor y período de demostración. Cifras deterministas que escalan con el
 * período; qué filas ve cada rol imita a la API: administrador = equipo, asesor = lo suyo, solo
 * lectura = solo los totales.
 */

const DAY = 86_400_000
const DAYS: Record<DashboardReportPeriod, number> = {
  last_7d: 7,
  last_30d: 30,
  last_90d: 90,
  this_month: 18,
  last_month: 31,
}

/** Perfil base por asesor (cifras de una semana). */
const BASE = [
  { leads: 9, scheduled: 4, done: 3, noShow: 1, minutes: 7 },
  { leads: 6, scheduled: 3, done: 2, noShow: 0, minutes: 18 },
  { leads: 3, scheduled: 1, done: 1, noShow: 0, minutes: 42 },
]

const metrics = (b: (typeof BASE)[number], weeks: number): DashboardReportMetrics => ({
  leadsAttended: Math.round(b.leads * weeks),
  repliesSent: Math.round(b.leads * weeks * 4.2),
  appointmentsScheduled: Math.round(b.scheduled * weeks),
  appointmentsCompleted: Math.round(b.done * weeks),
  appointmentsNoShow: Math.round(b.noShow * weeks),
  medianResponseMinutes: b.minutes,
  responseCount: Math.round(b.leads * weeks * 3),
})

function build(period: DashboardReportPeriod): DashboardReports {
  const user = mockSessionUser()
  const role = user?.role ?? 'admin'
  const weeks = DAYS[period] / 7
  const team = mockUsers.filter((u) => u.role !== 'read_only').slice(0, BASE.length)
  const rows: AdvisorReportRow[] = team.flatMap((u, i) => {
    const b = BASE[i]
    return b ? [{ userId: u.id, fullName: u.fullName, avatarUrl: null, ...metrics(b, weeks) }] : []
  })
  const sum = (f: (m: DashboardReportMetrics) => number) => rows.reduce((n, r) => n + f(r), 0)
  const totals: DashboardReportMetrics = {
    leadsAttended: sum((m) => m.leadsAttended),
    repliesSent: sum((m) => m.repliesSent),
    appointmentsScheduled: sum((m) => m.appointmentsScheduled) + Math.round(weeks),
    appointmentsCompleted: sum((m) => m.appointmentsCompleted),
    appointmentsNoShow: sum((m) => m.appointmentsNoShow),
    medianResponseMinutes: 14,
    responseCount: sum((m) => m.responseCount),
  }
  const to = new Date()
  const from = new Date(to.getTime() - DAYS[period] * DAY)
  const own = rows.filter((r) => r.userId === user?.id || r.fullName === user?.name)
  return {
    generatedAt: to.toISOString(),
    timezone: 'America/Bogota',
    period,
    from: from.toISOString(),
    to: to.toISOString(),
    visibility: role === 'admin' ? 'team' : role === 'agent' ? 'own' : 'totals',
    totals,
    advisors:
      role === 'admin' ? rows : role === 'agent' ? (own.length ? own : rows.slice(0, 1)) : [],
    surveys: surveys(rows, role, weeks),
  }
}

/** Encuestas de demostración (mismas reglas de rol que la API). */
function surveys(rows: AdvisorReportRow[], role: string, weeks: number): SurveyReports {
  const answered = Math.max(1, Math.round(4 * weeks))
  const totals = { sent: Math.round(answered * 1.3), answered, average: 4.4 }
  if (role === 'read_only') return { ...totals, comments: [], byAdvisor: [], byProperty: [] }
  const mine = role === 'agent' ? rows.slice(0, 1) : rows
  return {
    ...totals,
    comments: [
      { rating: 5, comment: 'Muy puntual y explicó todo con calma. ¡Gracias!' },
      { rating: 4, comment: 'El apartamento es tal cual las fotos; el parqueadero es pequeño.' },
    ],
    byAdvisor: mine.map((r, i) => ({
      id: r.userId,
      name: r.fullName,
      answered: Math.max(1, Math.round(answered / (i + 2))),
      average: [4.8, 4.3, 3.9, 4.5][i % 4] ?? 4.5,
    })),
    byProperty: [
      {
        id: 'c0de0000-0000-4000-8000-0000000000b1',
        name: 'Apartamento en Chapinero Alto',
        answered: 3,
        average: 4.7,
      },
      {
        id: 'c0de0000-0000-4000-8000-0000000000b2',
        name: 'Casa campestre en La Calera',
        answered: 2,
        average: 4,
      },
    ],
  }
}

export const dashboardReportsHandlers: HttpHandler[] = [
  http.get(v1('/dashboard/reports'), async ({ request }) => {
    await delay(350)
    const q = dashboardReportsQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    )
    if (!q.success || !DASHBOARD_REPORT_PERIODS.includes(q.data.period)) {
      return apiError(400, 'VALIDATION_ERROR', 'Período no válido')
    }
    return json(build(q.data.period))
  }),
]
