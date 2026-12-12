import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { LEAD_CLOSING_STATUSES, LEAD_VERIFICATION_SIGNALS } from './enums'

/*
 * revisión humana de lo que el asistente o el portal no pueden decidir solos.
 *
 * 1) Cierres: el asistente NUNCA marca un cliente como ganado o perdido. Si en la conversación
 *    parece cerrado, deja una sugerencia con evidencia (lo que dijo el cliente y cuándo) que el
 *    equipo confirma (el lead pasa al estado sugerido) o descarta.
 * 2) Verificación: los "Me interesa" del portal entran sin verificar y no cuentan en las
 *    métricas hasta una señal real (escribe por WhatsApp, cita confirmada o un asesor lo valida).
 *
 *   POST /v1/leads/:id/verify                     → LeadDetail  (leads:write; idempotente)
 *   POST /v1/leads/:id/close-suggestion/confirm   LeadCloseSuggestionAction → LeadDetail (leads:write)
 *   POST /v1/leads/:id/close-suggestion/dismiss   LeadCloseSuggestionAction → LeadDetail (leads:write)
 *
 * La sugerencia pendiente viaja en el lead (`closeSuggestion`, listado y detalle). Confirmar o
 * descartar una sugerencia que ya no es la pendiente (el asistente dejó otra) → 409.
 */

export const leadClosingStatusSchema = z.enum(LEAD_CLOSING_STATUSES)
export const leadVerificationSignalSchema = z.enum(LEAD_VERIFICATION_SIGNALS)

export const LEAD_VERIFICATION_LABELS: Record<(typeof LEAD_VERIFICATION_SIGNALS)[number], string> =
  {
    origin: 'Llegó por un canal identificado',
    whatsapp_reply: 'Respondió por WhatsApp',
    appointment: 'Cita confirmada',
    advisor: 'Validado por un asesor',
  }

/** Sugerencia de cierre pendiente del asistente (con la evidencia que la respalda). */
export const leadCloseSuggestionSchema = z.object({
  id: uuidSchema,
  suggestedStatus: leadClosingStatusSchema,
  /** Por qué lo cree el asistente (texto del modelo; NO es prueba por sí solo). */
  reason: z.string().nullable(),
  /** Último mensaje real del cliente cuando se sugirió (lo guarda la API, no el modelo). */
  evidence: z.object({
    text: z.string().nullable(),
    at: isoDateTimeSchema.nullable(),
    messageId: uuidSchema.nullable(),
  }),
  createdAt: isoDateTimeSchema,
})
export type LeadCloseSuggestion = z.infer<typeof leadCloseSuggestionSchema>

export const leadCloseSuggestionActionSchema = z.object({
  /** La sugerencia que el usuario vio (evita confirmar una que el asistente ya cambió). */
  suggestionId: uuidSchema,
})
export type LeadCloseSuggestionAction = z.infer<typeof leadCloseSuggestionActionSchema>

/** Filtros del listado y del tablero (`?verification=unverified`, `?closeSuggestion=pending`). */
export const leadVerificationFilterSchema = z.enum(['verified', 'unverified'])
export const leadCloseSuggestionFilterSchema = z.literal('pending')
