import { z } from 'zod'
import { surveyReportsSchema } from './client-automations'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * Reportes del dashboard por asesor y por período.
 *   GET /v1/dashboard/reports?period=last_30d → DashboardReports   (dashboard:read)
 * Períodos en la zona horaria de la inmobiliaria; «últimos N días» incluyen hoy.
 *
 * Qué se cuenta (supuestos):
 *  - Leads atendidos: leads distintos a los que la persona respondió desde el panel en el período
 *    (mensajes con su usuario; lo escrito desde la app del proveedor no tiene usuario y no se
 *    atribuye a nadie, pero sí cuenta en el total del equipo cuando se conoce la persona).
 *  - Citas agendadas: citas CREADAS en el período y asignadas a la persona (cualquier estado).
 *  - Citas realizadas / no asistió: con fecha de visita dentro del período.
 *  - Tiempo de respuesta: minutos corridos entre el primer mensaje del cliente que quedó sin
 *    responder y la primera respuesta humana (se descartan las de más de 7 días); se informa la
 *    MEDIANA (no la distorsionan unos pocos casos de fin de semana) y cuántas respuestas la forman.
 *
 * Quién ve qué (paridad con la API): administrador = equipo y cada asesor; asesor = sus propias
 * cifras y los totales del equipo; solo lectura = solo los totales del equipo.
 */

export const DASHBOARD_REPORT_PERIODS = [
  'last_7d',
  'last_30d',
  'last_90d',
  'this_month',
  'last_month',
] as const
export type DashboardReportPeriod = (typeof DASHBOARD_REPORT_PERIODS)[number]

export const DEFAULT_DASHBOARD_REPORT_PERIOD: DashboardReportPeriod = 'last_30d'

export const DASHBOARD_REPORT_PERIOD_LABELS: Record<DashboardReportPeriod, string> = {
  last_7d: 'Últimos 7 días',
  last_30d: 'Últimos 30 días',
  last_90d: 'Últimos 90 días',
  this_month: 'Este mes',
  last_month: 'Mes pasado',
}

export const dashboardReportsQuerySchema = z.object({
  period: z.enum(DASHBOARD_REPORT_PERIODS).default(DEFAULT_DASHBOARD_REPORT_PERIOD),
})
export type DashboardReportsQuery = z.infer<typeof dashboardReportsQuerySchema>

const count = z.number().int().nonnegative()

const reportMetricsSchema = z.object({
  leadsAttended: count,
  /** Respuestas escritas desde el panel. */
  repliesSent: count,
  appointmentsScheduled: count,
  appointmentsCompleted: count,
  appointmentsNoShow: count,
  /** Mediana del tiempo de respuesta en minutos (null sin respuestas medibles). */
  medianResponseMinutes: z.number().nonnegative().nullable(),
  /** Respuestas que forman esa mediana. */
  responseCount: count,
})
export type DashboardReportMetrics = z.infer<typeof reportMetricsSchema>

export const advisorReportRowSchema = reportMetricsSchema.extend({
  userId: uuidSchema,
  fullName: z.string(),
  avatarUrl: z.string().nullable(),
})
export type AdvisorReportRow = z.infer<typeof advisorReportRowSchema>

export const dashboardReportsSchema = z.object({
  generatedAt: isoDateTimeSchema,
  timezone: z.string(),
  period: z.enum(DASHBOARD_REPORT_PERIODS),
  /** Inicio (incluido) y fin (excluido) del período. */
  from: isoDateTimeSchema,
  to: isoDateTimeSchema,
  /** Qué filas trae `advisors`: todo el equipo, solo las del usuario o ninguna. */
  visibility: z.enum(['team', 'own', 'totals']),
  totals: reportMetricsSchema,
  advisors: z.array(advisorReportRowSchema),
  /**
   * encuestas de satisfacción de las visitas del período (por fecha de la visita). Asesor:
   * solo las de sus citas; solo lectura: solo los totales (sin filas ni comentarios).
   */
  surveys: surveyReportsSchema,
})
export type DashboardReports = z.infer<typeof dashboardReportsSchema>
