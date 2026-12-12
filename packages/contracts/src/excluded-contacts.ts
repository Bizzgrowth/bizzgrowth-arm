import { z } from 'zod'
import {
  isoDateTimeSchema,
  optionalText,
  paginationQuerySchema,
  phoneE164Schema,
  uuidSchema,
} from './common'

/*
 * Contactos excluidos: el bot NO responde a estos números.
 *   GET    /v1/excluded-contacts          ExcludedContactListQuery → Paginated<ExcludedContact>
 *   POST   /v1/excluded-contacts          ExcludedContactCreateInput → 201 ExcludedContact
 *          (excluded_contacts:write; repetido → 409 CONFLICT "Ese contacto ya está excluido")
 *   DELETE /v1/excluded-contacts/:id      → Deleted ("reincluir")
 * v1 no validaba el teléfono ni guardaba `created_by`.
 *
 * `source` dice por qué está excluido: a mano (`manual`), porque el titular revocó la
 * autorización por chat (`revocation`: sus mensajes se guardan para el equipo, sin IA ni
 * respuestas automáticas) o porque se suprimieron sus datos (`suppression`: solo queda una
 * HUELLA irreversible del teléfono o de la cuenta de Instagram/Messenger, `phone` = null).
 */

/** `opt_out` = pidió "no me escriban más": sin proactivos; NO borra datos ni revoca. */
export const EXCLUDED_CONTACT_SOURCES = ['manual', 'revocation', 'suppression', 'opt_out'] as const
export type ExcludedContactSource = (typeof EXCLUDED_CONTACT_SOURCES)[number]

export const excludedContactCreateSchema = z.object({
  phone: phoneE164Schema,
  name: optionalText(120),
  reason: optionalText(500),
})
export type ExcludedContactCreateInput = z.infer<typeof excludedContactCreateSchema>

export const excludedContactListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
})
export type ExcludedContactListQuery = z.infer<typeof excludedContactListQuerySchema>

export const excludedContactSchema = z.object({
  id: uuidSchema,
  /** Null si solo queda la huella (datos suprimidos o cliente de Instagram/Messenger sin teléfono). */
  phone: z.string().nullable(),
  source: z.enum(EXCLUDED_CONTACT_SOURCES).default('manual'),
  name: z.string().nullable(),
  reason: z.string().nullable(),
  createdBy: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
})
export type ExcludedContact = z.infer<typeof excludedContactSchema>
