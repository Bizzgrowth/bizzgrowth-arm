import { z } from 'zod'
import { isoDateTimeSchema, paginationQuerySchema, uuidSchema } from './common'
import {
  CONSENT_CHANNELS,
  CONSENT_EVENTS,
  CONSENT_PURPOSES,
  CONSENT_SUBJECT_TYPES,
  CONSENT_VERSIONS,
  LEGAL_DOCUMENT_KEYS,
} from './legal'

/*
 * Evidencia de autorizaciones de tratamiento de datos (Ley 1581 art. 9; Decreto 1377 de
 * 2013 art. 7–8): qué texto (versión + SHA-256) aceptó cada titular, cuándo, desde qué IP y por
 * qué canal. Solo lectura desde el panel:
 *   GET /v1/leads/:id/consents   → { items: ConsentRecord[] }       (leads:read; IP oculta a read_only)
 *   GET /v1/consents             ConsentListQuery → Paginated<…>    (admin: audit:read)
 * La escribe la API al recibir cada formulario o al enviar el aviso del asistente; desde el alta manual
 * también al registrar un lead a mano (declaración), al revocar por chat y al suprimir.
 */

export const consentPurposeSchema = z.enum(CONSENT_PURPOSES)
export const consentChannelSchema = z.enum(CONSENT_CHANNELS)
export const consentSubjectTypeSchema = z.enum(CONSENT_SUBJECT_TYPES)
export const consentEventSchema = z.enum(CONSENT_EVENTS)

/** Versión del texto que vio quien envía el formulario (opcional: si falta, la vigente). */
export const consentVersionSchema = z
  .string()
  .max(60)
  .refine((v) => CONSENT_VERSIONS.includes(v), 'Versión de la autorización desconocida')

export const consentRecordSchema = z.object({
  id: uuidSchema,
  subjectType: consentSubjectTypeSchema,
  subjectId: uuidSchema.nullable(),
  purpose: consentPurposeSchema,
  /** otorgada, revocada o datos suprimidos (se deriva de `purpose`). */
  event: consentEventSchema,
  channel: consentChannelSchema,
  /** Versión del texto de la autorización (`portal-contacto/1`…). */
  consentVersion: z.string(),
  /** SHA-256 (hex) del texto exacto aceptado. */
  textSha256: z.string(),
  /** Documento al que remite y su versión vigente en ese momento. */
  document: z.enum(LEGAL_DOCUMENT_KEYS),
  documentVersion: z.string(),
  /** Referencia del inmueble del formulario del portal (si aplica). */
  propertyId: uuidSchema.nullable(),
  /** IP del titular (null en canales de mensajería; oculta a solo lectura). */
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  /** usuario del panel que la declaró (`manual_entry`, revocatoria o supresión registradas). */
  declaredBy: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
})
export type ConsentRecord = z.infer<typeof consentRecordSchema>

export const consentListQuerySchema = paginationQuerySchema.extend({
  subjectType: consentSubjectTypeSchema.optional(),
  subjectId: uuidSchema.optional(),
  purpose: consentPurposeSchema.optional(),
})
export type ConsentListQuery = z.infer<typeof consentListQuerySchema>
