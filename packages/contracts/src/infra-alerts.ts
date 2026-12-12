import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * AVISOS DEL SERVIDOR (docs/seguridad/ALERTAS-SERVIDOR.md). `scripts/vigilar.sh` (timer en el
 * VPS, cada 10 min) mide el servidor y lo REPORTA a la API; la API aplica los umbrales editables
 * en el panel, deduplica y avisa por los destinos de la plataforma con el tema `infra`
 * (WhatsApp al celular o al grupo y/o correo): un aviso cuando algo empieza a fallar, un
 * recordatorio cada `repeatMinutes` mientras siga igual y otro cuando se recupera.
 *
 *   GET   /platform/infra/alerts        → InfraAlertsView (ajustes, avisos abiertos, último reporte)
 *   PATCH /platform/infra/alerts        InfraAlertsSettingsInput → InfraAlertsView
 *   POST  /platform/infra/alerts/test   → { sent, targets }  (aviso de prueba a los destinos `infra`)
 *   GET   /internal/infra/config        → InfraThresholds     (solo red interna; clave de servicio)
 *   POST  /internal/infra/report        InfraReport → InfraReportResult (idem)
 * Los destinos (celulares, grupo, correos) son los de «Avisos cuando la IA falla» de la consola,
 * con el tema «Servidor» marcado.
 */

/** Valores por defecto de los umbrales (se editan en Consola › IA › Avisos del servidor). */
export const INFRA_ALERT_DEFAULTS = {
  diskPercent: 85,
  memoryPercent: 90,
  certDays: 14,
  backupHours: 26,
  repeatMinutes: 360,
} as const
export const INFRA_ALERT_LIMITS = {
  diskPercent: { min: 50, max: 99 },
  memoryPercent: { min: 50, max: 99 },
  certDays: { min: 1, max: 60 },
  backupHours: { min: 2, max: 240 },
  repeatMinutes: { min: 15, max: 1440 },
} as const
/** Un aviso «de atención» (p. ej. respaldo externo sin configurar) se recuerda solo una vez al día. */
export const INFRA_WARN_REPEAT_MINUTES = 1440
/** Si vigilar.sh no reporta en este tiempo, la propia API avisa «la vigilancia dejó de reportar». */
export const INFRA_WATCHDOG_MINUTES = 45

const intIn = (k: keyof typeof INFRA_ALERT_LIMITS) =>
  z.number().int().min(INFRA_ALERT_LIMITS[k].min).max(INFRA_ALERT_LIMITS[k].max)

export const infraThresholdsSchema = z.object({
  diskPercent: intIn('diskPercent'),
  memoryPercent: intIn('memoryPercent'),
  certDays: intIn('certDays'),
  backupHours: intIn('backupHours'),
  repeatMinutes: intIn('repeatMinutes'),
})
export type InfraThresholds = z.infer<typeof infraThresholdsSchema>

export const infraAlertsSettingsInputSchema = infraThresholdsSchema
  .extend({
    enabled: z.boolean(),
    /** Inmobiliaria cuya línea de WhatsApp conectada envía los avisos (null = la primera con línea). */
    viaTenantId: z.uuid('Identificador inválido').nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nada que actualizar')
export type InfraAlertsSettingsInput = z.infer<typeof infraAlertsSettingsInputSchema>

export const INFRA_LEVELS = ['critical', 'warn'] as const
export type InfraLevel = (typeof INFRA_LEVELS)[number]

/** Clave estable de un chequeo: `servicio:api`, `disco`, `whatsapp:+57300…`. */
const checkKeySchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9_.:+-]+$/, 'Clave inválida')

/**
 * Lo que mide vigilar.sh en el servidor. Cada métrica es opcional: si no se pudo medir se omite
 * (no se avisa de lo que no se sabe). Los umbrales NO viajan: los aplica la API.
 */
export const infraMetricsSchema = z.strictObject({
  diskPercent: z.number().min(0).max(100).optional(),
  memoryPercent: z.number().min(0).max(100).optional(),
  /** Días que le quedan al certificado TLS de la web (negativo = vencido). */
  certDaysLeft: z.number().min(-3650).max(3650).optional(),
  /** Horas desde el último volcado bueno de la base (null = todavía ninguno). */
  backupAgeHours: z.number().min(0).nullable().optional(),
  /** Estado del respaldo externo: `sin-configurar` no es un fallo, es un aviso de atención. */
  externalBackup: z
    .strictObject({
      configured: z.boolean(),
      ageHours: z.number().min(0).nullable().optional(),
      error: z.string().max(200).optional(),
    })
    .optional(),
})
export type InfraMetrics = z.infer<typeof infraMetricsSchema>

/** Un chequeo ya decidido por el servidor (servicio caído, web sin respuesta…). */
export const infraCheckSchema = z.strictObject({
  key: checkKeySchema,
  ok: z.boolean(),
  level: z.enum(INFRA_LEVELS).default('critical'),
  /** Qué falla, en una frase (se muestra tal cual en el aviso). */
  summary: z.string().trim().min(1).max(300),
})
export type InfraCheck = z.infer<typeof infraCheckSchema>

export const infraReportSchema = z.strictObject({
  host: z.string().trim().min(1).max(80),
  checks: z.array(infraCheckSchema).max(60).default([]),
  metrics: infraMetricsSchema.default({}),
})
export type InfraReport = z.infer<typeof infraReportSchema>

export const infraReportResultSchema = z.object({
  opened: z.number().int(),
  recovered: z.number().int(),
  reminded: z.number().int(),
  /** `false` si los avisos están apagados en el panel. */
  enabled: z.boolean(),
})
export type InfraReportResult = z.infer<typeof infraReportResultSchema>

export const infraOpenAlertSchema = z.object({
  key: z.string(),
  level: z.enum(INFRA_LEVELS),
  summary: z.string(),
  openedAt: isoDateTimeSchema,
  lastNotifiedAt: isoDateTimeSchema.nullable(),
  notifyCount: z.number().int(),
})
export type InfraOpenAlert = z.infer<typeof infraOpenAlertSchema>

export const infraAlertsViewSchema = z.object({
  enabled: z.boolean(),
  viaTenantId: uuidSchema.nullable(),
  thresholds: infraThresholdsSchema,
  defaults: infraThresholdsSchema,
  open: z.array(infraOpenAlertSchema),
  lastReportAt: isoDateTimeSchema.nullable(),
  lastReportHost: z.string().nullable(),
  /** Destinos activos con el tema «Servidor» (0 = nadie recibe los avisos). */
  targets: z.number().int(),
})
export type InfraAlertsView = z.infer<typeof infraAlertsViewSchema>

export const infraTestResultSchema = z.object({
  targets: z.number().int(),
  sent: z.number().int(),
})
export type InfraTestResult = z.infer<typeof infraTestResultSchema>
