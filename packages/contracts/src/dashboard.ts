import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import {
  APPOINTMENT_STATUSES,
  CHANNEL_TYPES,
  ESCALATION_PRIORITIES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  PROPERTY_TYPES,
} from './enums'

/*
 * Dashboard.
 *   GET    /v1/dashboard/stats          → DashboardStats (agregados en SQL; v1 descargaba todas las filas)
 *   POST   /v1/dashboard/chat           DashboardChatInput → DashboardChatAnswer (text-to-SQL seguro, 20/min por usuario)
 *   GET    /v1/dashboard/chat/history   → { messages: DashboardChatMessage[] } (los 50 MÁS RECIENTES del usuario, en orden cronológico)
 *   DELETE /v1/dashboard/chat/history   → { deleted: number }  (solo los del usuario; permitido a read_only)
 * Semana y "hoy" según `tenant.settings.timezone`.
 */

const count = z.number().int().nonnegative()

export const dashboardStatsSchema = z.object({
  generatedAt: isoDateTimeSchema,
  timezone: z.string(),
  properties: z.object({
    total: count,
    active: count,
    forSale: count,
    forRent: count,
    /** Suma de `price` de activas en venta (v1 mezclaba venta y arriendo). */
    saleValue: z.number().nonnegative(),
    /** Suma de canon mensual (`rentPrice` o `price`) de activas en arriendo. */
    monthlyRentValue: z.number().nonnegative(),
    byType: z.record(z.enum(PROPERTY_TYPES), count),
  }),
  leads: z.object({
    total: count,
    newLast30d: count,
    newPrevious30d: count,
    /** Variación % de nuevos (null si el periodo anterior es 0). */
    trendPct: z.number().nullable(),
    won: count,
    lost: count,
    /** won / (won + lost) en % (null sin cerrados). */
    conversionRate: z.number().nullable(),
    avgScore: z.number().nullable(),
    /** Sin contacto o en estado `new`. */
    uncontacted: count,
    byStatus: z.record(z.enum(LEAD_STATUSES), count),
    /** Origen de los leads (whatsapp, web, manual, referido). */
    bySource: z.record(z.enum(LEAD_SOURCES), count),
    /** Últimas 8 semanas (lunes como inicio), la más antigua primero. */
    byWeek: z.array(z.object({ weekStart: z.string(), count })),
  }),
  appointments: z.object({
    today: count,
    /** Semana en curso (lunes a domingo), estados scheduled/confirmed/pending_approval. */
    thisWeek: count,
    upcoming: count,
    pendingApproval: count,
  }),
  escalations: z.object({
    open: count,
    inProgress: count,
    critical: count,
    /** Abiertas + en gestión por prioridad. */
    byPriority: z.record(z.enum(ESCALATION_PRIORITIES), count),
  }),
  recentLeads: z.array(
    z.object({
      id: uuidSchema,
      name: z.string().nullable(),
      /** Nulo cuando el cliente escribió por WhatsApp sin compartir su número (identidad LID). */
      phone: z.string().nullable(),
      channel: z.enum(CHANNEL_TYPES).default('whatsapp'),
      /** Miniatura versionada de la foto de perfil (null sin foto; nula para solo lectura: FIELD_POLICY). */
      avatarUrl: z.string().nullable().default(null),
      status: z.enum(LEAD_STATUSES),
      createdAt: isoDateTimeSchema,
    }),
  ),
  recentActivity: z.array(
    z.object({
      type: z.enum(['lead', 'appointment', 'escalation']),
      id: uuidSchema,
      title: z.string(),
      at: isoDateTimeSchema,
    }),
  ),
  /**
   * Series semanales para la gráfica de área y las mini-gráficas de los KPI: 12 semanas
   * (lunes, zona del tenant), la más antigua primero; la última es la semana en curso.
   */
  trends: z.object({
    weeks: z.array(z.string()),
    /** Leads creados por semana. */
    leads: z.array(count),
    /** Citas por semana de la fecha de la cita (sin canceladas). */
    appointments: z.array(count),
    /** Propiedades creadas por semana. */
    properties: z.array(count),
  }),
  /** Próximas 5 citas (agendadas, confirmadas o por aprobar; incluye la que está en curso). */
  upcomingAppointments: z.array(
    z.object({
      id: uuidSchema,
      scheduledAt: isoDateTimeSchema,
      durationMinutes: count,
      status: z.enum(APPOINTMENT_STATUSES),
      leadId: uuidSchema,
      leadName: z.string().nullable(),
      /** Enmascarado para read_only (FIELD_POLICY, clave `phone`). */
      phone: z.string().nullable(),
      leadChannel: z.enum(CHANNEL_TYPES).default('whatsapp'),
      /** Foto del lead (misma regla que `recentLeads[].avatarUrl`). */
      avatarUrl: z.string().nullable().default(null),
      propertyTitle: z.string().nullable(),
    }),
  ),
})
export type DashboardStats = z.infer<typeof dashboardStatsSchema>

export const dashboardChatInputSchema = z.object({
  message: z.string().trim().min(1, 'Escribe una pregunta').max(2000, 'Máximo 2000 caracteres'),
})
export type DashboardChatInput = z.infer<typeof dashboardChatInputSchema>

export const dashboardChatAnswerSchema = z.object({
  response: z.string(),
  /** SQL ejecutado (solo lectura) o null si la IA respondió sin consultar. */
  query: z.string().nullable(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())).max(100),
})
export type DashboardChatAnswer = z.infer<typeof dashboardChatAnswerSchema>

export const dashboardChatMessageSchema = z.object({
  id: uuidSchema,
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  sqlQuery: z.string().nullable(),
  createdAt: isoDateTimeSchema,
})
export type DashboardChatMessage = z.infer<typeof dashboardChatMessageSchema>
