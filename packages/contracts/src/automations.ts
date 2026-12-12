import { z } from 'zod'
import { isoDateTimeSchema, NOTHING_TO_UPDATE_CHECK, uuidSchema } from './common'
import type { AutomationType } from './enums'

/*
 * Automatizaciones por tenant (las ejecutan los jobs de pg-boss).
 *   GET   /v1/automations            → { items: Automation[] } (las del panel; crea las faltantes con defaults)
 *   PATCH /v1/automations/:type      AutomationUpdateInput → Automation (admin, `automations:manage`)
 * `config` es jsonb (snake_case); se valida contra el esquema de su tipo (v1 permitía NaN o 0).
 *
 * `reminders` se RETIRÓ del panel. Qué recordatorios salen lo decide SOLO el nodo
 * «Recordatorios y confirmación» del asistente publicado (un solo interruptor). La fila se
 * conserva: en una inmobiliaria que aún no publicó su asistente, siembra ese nodo (migrate.ts).
 */

/**
 * Automatizaciones retiradas del panel (la fila queda como dato heredado). `followup` (dos
 * seguimientos por horas) nunca tuvo un job que la ejecutara; la reemplaza `cold_followup` (UN
 * seguimiento redactado por la IA). Se retira para que nadie la crea encendida.
 */
export const RETIRED_AUTOMATION_TYPES = ['reminders', 'followup'] as const

/** Las que se ven y se editan en Configuración › Automatizaciones. */
export const PANEL_AUTOMATION_TYPES = [
  'retry_queue',
  'auto_despause',
  'unanswered_escalation',
  'expire_approvals',
  'cold_followup',
  'visit_survey',
] as const satisfies readonly Exclude<AutomationType, (typeof RETIRED_AUTOMATION_TYPES)[number]>[]

export const automationTypeSchema = z.enum(PANEL_AUTOMATION_TYPES)

const hours = z.number().int().min(1, 'Mínimo 1 hora').max(720, 'Máximo 720 horas')

/** Configuración por tipo. */
export const automationConfigSchemas = {
  /** Recordatorios de citas por WhatsApp (plantillas 24 h y 1 h antes). */
  reminders: z.object({
    remind_24h: z.boolean().default(true),
    remind_1h: z.boolean().default(true),
  }),
  /** Reintentos de la cola `pending_messages` (backoff 1–16 min). */
  retry_queue: z.object({ max_retries: z.number().int().min(1).max(10).default(5) }),
  /** Reanuda el bot tras una pausa automática (no la manual). */
  auto_despause: z.object({ hours: hours.default(24) }),
  /** Re-escala si nadie responde una escalación abierta. */
  unanswered_escalation: z.object({
    minutes: z.number().int().min(5, 'Mínimo 5 minutos').max(1440).default(30),
  }),
  /** Cancela citas `pending_approval` sin respuesta del propietario. */
  expire_approvals: z.object({ hours: hours.default(24) }),
  /** Seguimiento a leads sin respuesta (primer y segundo toque). */
  followup: z
    .object({
      first_hours: hours.default(24),
      second_hours: hours.default(72),
    })
    .refine((c) => c.second_hours > c.first_hours, {
      message: 'El segundo seguimiento debe ser posterior al primero',
      path: ['second_hours'],
    }),
  /**
   * UN seguimiento a un cliente que dejó de responder hace `days` días tras una
   * conversación con intención real (lo redacta la IA). Ver RECORDATORIOS-MATRIZ.md §7.
   */
  cold_followup: z.object({
    days: z.number().int().min(1, 'Mínimo 1 día').max(14, 'Máximo 14 días').default(2),
  }),
  /** encuesta de satisfacción (1–5 + comentario) `delay_hours` después de la visita. */
  visit_survey: z.object({
    delay_hours: z.number().int().min(1, 'Mínimo 1 hora').max(48, 'Máximo 48 horas').default(2),
  }),
} as const satisfies Record<AutomationType, z.ZodType>

export type AutomationConfigs = {
  [K in AutomationType]: z.infer<(typeof automationConfigSchemas)[K]>
}

/** Valores con que nace cada tenant (registro) o se completan las faltantes. */
export const DEFAULT_AUTOMATIONS: {
  [K in AutomationType]: { enabled: boolean; config: AutomationConfigs[K] }
} = {
  reminders: { enabled: true, config: { remind_24h: true, remind_1h: true } },
  retry_queue: { enabled: true, config: { max_retries: 5 } },
  auto_despause: { enabled: true, config: { hours: 24 } },
  unanswered_escalation: { enabled: false, config: { minutes: 30 } },
  expire_approvals: { enabled: true, config: { hours: 24 } },
  followup: { enabled: false, config: { first_hours: 24, second_hours: 72 } },
  // Escriben a clientes → apagadas por defecto.
  cold_followup: { enabled: false, config: { days: 2 } },
  visit_survey: { enabled: false, config: { delay_hours: 2 } },
}

export const AUTOMATION_LABELS: Record<AutomationType, { title: string; description: string }> = {
  reminders: {
    title: 'Recordatorios de citas',
    description: 'Envía recordatorios por WhatsApp 24 horas y 1 hora antes de cada visita.',
  },
  retry_queue: {
    title: 'Reintento de mensajes',
    description: 'Reintenta los mensajes que fallaron al enviarse o registrarse.',
  },
  auto_despause: {
    title: 'Reactivar el Empleado IA',
    description: 'Reanuda el Empleado IA tras una pausa automática pasado el tiempo configurado.',
  },
  unanswered_escalation: {
    title: 'Escalaciones sin respuesta',
    description: 'Avisa de nuevo si una escalación sigue abierta sin atención.',
  },
  expire_approvals: {
    title: 'Vencimiento de aprobaciones',
    description: 'Cancela las visitas que el propietario no aprobó a tiempo.',
  },
  followup: {
    title: 'Seguimiento de leads',
    description: 'Escribe a los leads que dejaron de responder.',
  },
  cold_followup: {
    title: 'Seguimiento de clientes fríos',
    description:
      'Si un cliente con interés real deja de responder, el Empleado IA le escribe UN solo mensaje útil (en horario legal y sin chats tomados por un asesor).',
  },
  visit_survey: {
    title: 'Encuesta después de la visita',
    description:
      'Tras una visita marcada como realizada, el Empleado IA pide una calificación de 1 a 5 y un comentario opcional (una vez por cita).',
  },
}

export const automationSchema = z.object({
  id: uuidSchema,
  type: automationTypeSchema,
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
  updatedAt: isoDateTimeSchema,
})
export type Automation = z.infer<typeof automationSchema>

/** El `config` se valida en la API con `automationConfigSchemas[type]` (parcial, se fusiona). */
export const automationUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => v.enabled !== undefined || v.config !== undefined, NOTHING_TO_UPDATE_CHECK)
export type AutomationUpdateInput = z.infer<typeof automationUpdateSchema>
