import { z } from 'zod'
import { uuidSchema } from './common'

/*
 * Automatizaciones del Empleado IA HACIA CLIENTES (RECORDATORIOS-MATRIZ.md §7).
 * Seguimiento único de clientes fríos, confirmación con «Sí, voy» / «Reprogramar» y encuesta de
 * satisfacción después de la visita. Aquí: estados, motivos de omisión, opciones de los menús y
 * la sección de encuestas de `GET /v1/dashboard/reports`.
 */

/** Estado de una encuesta (`visit_surveys.status`). */
export const VISIT_SURVEY_STATUSES = ['sent', 'answered', 'skipped'] as const
export type VisitSurveyStatus = (typeof VISIT_SURVEY_STATUSES)[number]

/**
 * Por qué una automatización NO le escribió al cliente. `hours` (fuera de la franja legal) y
 * `daily_cap` (ya recibió el máximo de mensajes sin escribir en 24 h) solo APLAZAN: se vuelve a
 * intentar en la siguiente pasada; el resto es definitivo para ese envío.
 */
export const CLIENT_AUTOMATION_BLOCKS = [
  'hours',
  'daily_cap',
  'excluded',
  'team',
  'spam',
  'taken',
  'paused',
  'bot_disabled',
  'window_closed',
  'no_channel',
  'test_mode',
  'no_intent',
  'ai_failed',
] as const
export type ClientAutomationBlock = (typeof CLIENT_AUTOMATION_BLOCKS)[number]
/** Bloqueos que solo aplazan el envío (se reintenta en la siguiente pasada del job). */
export const DEFERRING_AUTOMATION_BLOCKS: readonly ClientAutomationBlock[] = ['hours', 'daily_cap']

export const CLIENT_AUTOMATION_BLOCK_TEXT: Record<ClientAutomationBlock, string> = {
  hours:
    'fuera del horario permitido (Ley 2300: lun–vie 7–19 h, sáb 8–15 h, sin domingos ni festivos)',
  daily_cap: 'el cliente ya recibió el máximo de mensajes sin haber escrito en 24 h',
  excluded: 'el cliente pidió no recibir mensajes o revocó su autorización',
  team: 'el contacto es del equipo',
  spam: 'el contacto está marcado como spam',
  taken: 'un asesor tomó el chat',
  paused: 'el Empleado IA está en pausa en ese chat',
  bot_disabled: 'el Empleado IA está apagado',
  window_closed:
    'la ventana de 24 h de la API oficial está cerrada y no hay plantilla aprobada para este mensaje',
  no_channel: 'la vía del chat no está conectada',
  test_mode: 'el número está en modo prueba',
  no_intent: 'la IA no vio una conversación con intención real (solo saludos)',
  ai_failed: 'la IA no pudo redactar el mensaje',
}

/** Ids de las opciones del menú de confirmación (prefijo `menu:` del menú). */
export const apptConfirmOptionId = (appointmentId: string) => `menu:appt_confirm:${appointmentId}`
export const apptRescheduleOptionId = (appointmentId: string) =>
  `menu:appt_reschedule:${appointmentId}`
/** Textos de las opciones (≤ 20 caracteres: caben en un botón de Meta). */
export const APPT_CONFIRM_OPTIONS = { yes: 'Sí, voy', reschedule: 'Reprogramar' } as const

/**
 * botones de la plantilla de Meta `seguimiento_cliente` (seguimiento en frío fuera de 24 h).
 * Los ids vuelven como payload del botón y se resuelven con el menú del mensaje:
 * «Ya no busco» = baja de los proactivos (`opt_out`); «Sí, cuéntame» = sigue la IA.
 */
export const COLD_FOLLOWUP_OPTION_IDS = {
  yes: 'menu:followup:yes',
  stop: 'menu:followup:stop',
} as const
/** Textos de los botones (≤ 20 caracteres: caben en un botón de Meta). */
export const COLD_FOLLOWUP_OPTIONS = { yes: 'Sí, cuéntame', stop: 'Ya no busco' } as const

/** Id de la opción de calificación `n` (1–5) de la encuesta. */
export const surveyRatingOptionId = (surveyId: string, n: number) => `menu:survey:${surveyId}:${n}`
/** Títulos de las 5 opciones (≤ 24 caracteres: filas de una lista de Meta). */
export const SURVEY_RATING_TITLES = [
  '1 ⭐ Muy mala',
  '2 ⭐ Mala',
  '3 ⭐ Regular',
  '4 ⭐ Buena',
  '5 ⭐ Excelente',
] as const

const count = z.number().int().nonnegative()
const average = z.number().min(1).max(5).nullable()

export const surveyReportRowSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  answered: count,
  average,
})
export type SurveyReportRow = z.infer<typeof surveyReportRowSchema>

/** Sección `surveys` de los reportes: totales, por asesor y por inmueble (mismas reglas de rol). */
export const surveyReportsSchema = z.object({
  sent: count,
  answered: count,
  average,
  /** Últimos comentarios (máx. 5), sin datos del cliente. */
  comments: z.array(z.object({ rating: z.number().int().min(1).max(5), comment: z.string() })),
  byAdvisor: z.array(surveyReportRowSchema),
  byProperty: z.array(surveyReportRowSchema),
})
export type SurveyReports = z.infer<typeof surveyReportsSchema>
