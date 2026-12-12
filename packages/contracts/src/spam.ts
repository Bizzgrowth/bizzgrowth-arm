import { z } from 'zod'
import { isoDateTimeSchema } from './common'

/*
 * SPAM de contenido en las conversaciones del Empleado IA (promociones de servicios,
 * estafas, phishing, cadenas, ofertas de empleo, difusión masiva, bots de otras empresas,
 * encuestas automáticas). Diseño en docs/arquitectura/ASISTENTE-CONFIGURABLE.md §25.
 *
 *  - La API clasifica cada mensaje con señales baratas ANTES del turno (`messaging/spam`): spam
 *    evidente → no se responde; sospechoso → el turno lleva la pista y la IA decide con
 *    `marcar_spam` (la API lo valida: nunca a quien habla de inmuebles).
 *  - Marcado: el Empleado IA queda en pausa con motivo `spam` (sin escalar), la Bandeja lo muestra
 *    en «Spam» y «No es spam» (`POST /v1/conversations/:id/not-spam`) lo reactiva.
 */

/** Tipo de spam (lo elige la IA o el clasificador; el equipo lo ve en la Bandeja). */
export const SPAM_CATEGORIES = [
  'promotion',
  'scam',
  'phishing',
  'chain',
  'job_offer',
  'broadcast',
  'company_bot',
  'survey',
  'other',
] as const
export type SpamCategory = (typeof SPAM_CATEGORIES)[number]

/** Sensibilidad del detector (nodo «Reglas y límites»). */
export const SPAM_SENSITIVITIES = ['low', 'medium', 'high'] as const
export type SpamSensitivity = (typeof SPAM_SENSITIVITIES)[number]

/** Valores por defecto (encendido, sensibilidad media). Solo los usa la API. */
export const SPAM_DEFAULTS = {
  spam_protection: true,
  spam_sensitivity: 'medium',
} as const satisfies { spam_protection: boolean; spam_sensitivity: SpamSensitivity }

/** Quién lo marcó: el clasificador de la API o la IA (`marcar_spam`). */
export const SPAM_SOURCES = ['detector', 'agent'] as const
export type SpamSource = (typeof SPAM_SOURCES)[number]

/** Marca de spam de una fila de la Bandeja (null si la conversación no está en «Spam»). */
export const inboxSpamSchema = z.object({
  category: z.enum(SPAM_CATEGORIES),
  /** Motivo en lenguaje simple para el equipo («enlace acortado y premio»). */
  detail: z.string(),
  source: z.enum(SPAM_SOURCES),
  at: isoDateTimeSchema,
})
export type InboxSpam = z.infer<typeof inboxSpamSchema>
