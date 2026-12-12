import { z } from 'zod'

/*
 * RESPUESTA SUGERIDA por la IA para el asesor en la Bandeja (CANALES-Y-BANDEJA.md §23):
 *   POST /v1/conversations/:id/suggest-reply  SuggestReplyInput → ReplySuggestion
 *   (`conversations:write`; recurso ajeno = 404; tope diario por inmobiliaria → 429).
 * Es un BORRADOR: nunca se envía solo. El asesor lo usa (va al cuadro de texto), lo edita o lo
 * descarta. Usa el chat, la ficha del cliente y los inmuebles conversados; lo que no está en los
 * datos no se afirma y vuelve en `gaps` («confirma antes de enviar»).
 *
 * Resumen de las notas de voz LARGAS (copiloto del equipo y, opcional, clientes en la
 * Bandeja). Los ajustes viven en `tenants.settings.inbox` (Configuración › Bandeja).
 */

/** Qué disparó la sugerencia: el botón, al tomar el chat o al abrir uno tomado (automático). */
export const SUGGEST_TRIGGERS = ['button', 'take', 'open'] as const
export type SuggestTrigger = (typeof SUGGEST_TRIGGERS)[number]

export const suggestReplyInputSchema = z.strictObject({
  trigger: z.enum(SUGGEST_TRIGGERS).default('button'),
  /** «Otra»: no reutiliza la sugerencia guardada para el mismo mensaje (cuenta en el tope). */
  fresh: z.boolean().default(false),
})
export type SuggestReplyInput = z.infer<typeof suggestReplyInputSchema>

export const replySuggestionSchema = z.object({
  /** Borrador para el cliente (el asesor lo revisa antes de enviarlo). */
  text: z.string(),
  /** Lo que el cliente preguntó y NO está en los datos: el asesor lo confirma antes de enviar. */
  gaps: z.array(z.string()),
  /** Mensaje del cliente al que responde (el último). */
  forMessageId: z.uuid().nullable(),
  /** Reutilizada (mismo mensaje, sin gastar de nuevo). */
  cached: z.boolean(),
  /** Sugerencias usadas hoy por la inmobiliaria y el tope del día. */
  usage: z.object({ used: z.number().int(), limit: z.number().int() }),
})
export type ReplySuggestion = z.infer<typeof replySuggestionSchema>

/** Tope diario de sugerencias por inmobiliaria (Configuración › Bandeja). */
export const REPLY_SUGGEST_DAILY = { min: 10, max: 2000, default: 200 } as const

/** Umbral (segundos) desde el que una nota de voz es «larga» y se resume. */
export const VOICE_SUMMARY_SECONDS = { min: 20, max: 600, default: 60 } as const
