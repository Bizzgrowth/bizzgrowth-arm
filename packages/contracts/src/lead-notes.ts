import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * Notas del equipo sobre un lead, con autor y fecha.
 *   GET    /v1/leads/:id/notes            → { items: LeadNote[] }   (leads:read; la más nueva primero)
 *   POST   /v1/leads/:id/notes            LeadNoteInput → LeadNote  (leads:write; firma quien la escribe)
 *   DELETE /v1/leads/:id/notes/:noteId    → { deleted: true }       (su autor o un administrador)
 * Las notas no se editan (autor y fecha confiables). Son internas: no salen por WhatsApp ni las
 * lee el Empleado IA. El campo libre `lead.notes` (nota general del perfil) sigue aparte.
 */

export const LEAD_NOTE_MAX = 2000

export const leadNoteSchema = z.object({
  id: uuidSchema,
  leadId: uuidSchema,
  body: z.string(),
  /** Null si esa persona ya no está en el equipo (la nota conserva su nombre en `authorName`). */
  authorId: uuidSchema.nullable(),
  authorName: z.string(),
  /** Foto actual de quien la escribió; null si ya no está en el equipo o no tiene. */
  authorAvatarUrl: z.string().nullable().default(null),
  createdAt: isoDateTimeSchema,
})
export type LeadNote = z.infer<typeof leadNoteSchema>

export const leadNoteInputSchema = z.object({
  body: z.string().trim().min(1, 'Escribe la nota').max(LEAD_NOTE_MAX),
})
export type LeadNoteInput = z.infer<typeof leadNoteInputSchema>

/** `DELETE /v1/leads/:id/notes/:noteId`. */
export const leadNoteParamSchema = z.object({ id: uuidSchema, noteId: uuidSchema })
