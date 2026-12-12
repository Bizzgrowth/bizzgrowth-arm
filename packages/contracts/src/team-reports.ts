import { z } from 'zod'
import { isoDateTimeSchema, strictDeep, timeHHMMSchema, uuidSchema } from './common'
import { PROPERTY_TYPES } from './enums'

/*
 * AVISOS AL EQUIPO (resúmenes y alertas sin IA: consultas + plantilla).
 *   GET  /v1/team-reports/settings → TeamReportsView             (settings:manage)
 *   PUT  /v1/team-reports/settings TeamReportSettings → TeamReportsView (settings:manage)
 *   POST /v1/team-reports/preview  TeamReportPreviewInput → TeamReportPreview (settings:manage)
 *   GET  /v1/team-reports/demand?days=30 → DemandReport          (dashboard:read)
 *
 * Todo APAGADO por defecto (escribe al equipo). Los destinatarios son los destinos del equipo ya
 * registrados en Configuración › Notificaciones (`ai_alert_targets`): se eligen por id.
 * Detalle: `docs/arquitectura/AVISOS-AL-EQUIPO.md`.
 */

/** Días de la semana 0=domingo … 6=sábado. */
const weekdaySchema = z.number().int().min(0).max(6)

/** Resumen diario al grupo del equipo. */
export const teamDailySummarySchema = z.object({
  enabled: z.boolean().default(false),
  /** Hora local de la inmobiliaria (HH:MM). Sale en los 3 h siguientes si el servidor se atrasa. */
  time: timeHHMMSchema.default('07:30'),
  days: z.array(weekdaySchema).max(7).default([1, 2, 3, 4, 5, 6]),
  /** Destinos del equipo (ids de Configuración › Notificaciones) que lo reciben. */
  targetIds: z.array(uuidSchema).max(20).default([]),
  /** Con todo en cero: `false` (por defecto) no envía nada; `true` envía un mensaje corto. */
  sendWhenEmpty: z.boolean().default(false),
  /** una vez por semana el resumen suma «lo que piden y no hay». */
  includeDemand: z.boolean().default(false),
  demandWeekday: weekdaySchema.default(1),
})
export type TeamDailySummary = z.infer<typeof teamDailySummarySchema>

/** Alerta de cliente caliente (al asesor asignado o, sin asesor, a los destinos elegidos). */
export const teamHotLeadSchema = z.object({
  enabled: z.boolean().default(false),
  /** Cuántas señales distintas hacen falta (1–4). */
  minSignals: z.number().int().min(1).max(4).default(2),
  /** Ventana en días en la que se miran las señales. */
  windowDays: z.number().int().min(2).max(14).default(7),
  /** «Volvió a escribir»: mensajes en al menos N días distintos de la ventana. */
  returnDays: z.number().int().min(2).max(7).default(3),
  /** «Vio varias propiedades»: al menos N propiedades distintas mostradas en la ventana. */
  propertiesMin: z.number().int().min(2).max(10).default(3),
  /** Sin asesor asignado: destinos del equipo (vacío = los del tema «atención» o el admin). */
  targetIds: z.array(uuidSchema).max(20).default([]),
})
export type TeamHotLead = z.infer<typeof teamHotLeadSchema>

/** Qué cuenta como «búsqueda sin resultado suficiente». */
export const teamDemandSchema = z.object({
  /** Búsquedas con este número de resultados o menos (0 = solo las que no encontraron nada). */
  fewResultsMax: z.number().int().min(0).max(5).default(2),
})

export const teamReportSettingsSchema = z.object({
  daily: teamDailySummarySchema.default(teamDailySummarySchema.parse({})),
  hotLead: teamHotLeadSchema.default(teamHotLeadSchema.parse({})),
  demand: teamDemandSchema.default(teamDemandSchema.parse({})),
})
export type TeamReportSettings = z.infer<typeof teamReportSettingsSchema>

export const TEAM_REPORT_DEFAULTS: TeamReportSettings = teamReportSettingsSchema.parse({})

/** Cuerpo de `PUT /v1/team-reports/settings`: documento completo, estricto. */
export const teamReportSettingsInputSchema = strictDeep(
  z.object({
    daily: teamDailySummarySchema,
    hotLead: teamHotLeadSchema,
    demand: teamDemandSchema,
  }),
)
export type TeamReportSettingsInput = z.input<typeof teamReportSettingsInputSchema>

export const teamReportsViewSchema = z.object({
  settings: teamReportSettingsSchema,
  /** Zona horaria de la inmobiliaria (la hora del resumen se lee en ella). */
  timezone: z.string(),
  /** Último resumen diario enviado (o null). */
  lastDailyAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type TeamReportsView = z.infer<typeof teamReportsViewSchema>

/** Vista previa: con la configuración del formulario (aún sin guardar) o la guardada. */
export const teamReportPreviewInputSchema = strictDeep(
  z.object({ settings: teamReportSettingsInputSchema.optional() }),
)
export const teamReportPreviewSchema = z.object({
  /** Resumen de HOY con los datos reales (null = con todo en cero no se enviaría). */
  daily: z.string().nullable(),
  /** Ejemplo de alerta de cliente caliente (datos ficticios). */
  hotLead: z.string(),
})
export type TeamReportPreview = z.infer<typeof teamReportPreviewSchema>

/* ---------------------------------------------------------------- demanda */

export const DEMAND_REPORT_DAYS = [7, 30, 90] as const
export const demandReportQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((d) => (DEMAND_REPORT_DAYS as readonly number[]).includes(d), 'Período inválido')
    .default(30),
})

export const demandGroupSchema = z.object({
  key: z.string(),
  operationType: z.enum(['sale', 'rent']).nullable(),
  propertyType: z.enum(PROPERTY_TYPES).nullable(),
  city: z.string().nullable(),
  zone: z.string().nullable(),
  bedroomsMin: z.number().int().nullable(),
  /** Tope de precio agrupado (redondeado hacia arriba a un escalón). */
  priceMax: z.number().nullable(),
  /** Clientes (conversaciones) distintos que lo pidieron. */
  clients: z.number().int().nonnegative(),
  searches: z.number().int().nonnegative(),
  /** Cuántas de esas búsquedas no encontraron nada. */
  noResults: z.number().int().nonnegative(),
  lastAt: isoDateTimeSchema,
  /** Frase lista para mostrar («apartamento en venta, 3+ hab., Chía, hasta $350 M»). */
  label: z.string(),
})
export type DemandGroup = z.infer<typeof demandGroupSchema>

export const demandReportSchema = z.object({
  days: z.number().int(),
  fewResultsMax: z.number().int(),
  totalSearches: z.number().int().nonnegative(),
  groups: z.array(demandGroupSchema),
})
export type DemandReport = z.infer<typeof demandReportSchema>

/* --------------------------------------------------------- señales del lead */

/**
 * Señales de interés que marca el Empleado IA con `actualizar_lead(senal_interes=…)` (la IA
 * decide en cualquier idioma; aquí no hay regex de texto): preguntó por crédito / financiación /
 * subsidio / leasing, o pidió visitar un inmueble.
 */
export const LEAD_INTEREST_SIGNALS = ['financing', 'visit_request'] as const
export type LeadInterestSignal = (typeof LEAD_INTEREST_SIGNALS)[number]

/** Señales con las que se califica a un cliente caliente (las dos de la IA + las de los datos). */
export const HOT_LEAD_SIGNALS = ['visit', 'financing', 'returning', 'properties'] as const
export type HotLeadSignal = (typeof HOT_LEAD_SIGNALS)[number]

export const HOT_LEAD_SIGNAL_LABELS: Record<HotLeadSignal, string> = {
  visit: 'Pidió visita o agendó',
  financing: 'Preguntó por crédito o financiación',
  returning: 'Volvió a escribir varios días',
  properties: 'Vio varias propiedades',
}

export const TEAM_REPORT_WEEKDAY_LABELS = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const
