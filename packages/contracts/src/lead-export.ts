import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { consentRecordSchema } from './consents'
import { dataRequestSchema } from './data-rights'
import { CHANNEL_TYPES, MESSAGE_ROLES } from './enums'
import { leadSchema } from './leads'

/*
 * EXPORTACIÓN DE LOS DATOS DE UN TITULAR (Ley 1581 art. 8 lit. a y art. 14): todo lo que
 * la inmobiliaria tiene de un cliente en la plataforma, en un JSON, para responder una consulta
 * en un solo paso. `GET /v1/leads/:id/export` (permiso `leads:export`: solo administradores);
 * queda en la auditoría (`lead.exported`).
 */

export const LEAD_EXPORT_FORMAT = 'gyg-constructores.titular/1'

const exportMessageSchema = z.object({
  id: uuidSchema,
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  mediaType: z.string().nullable(),
  /** Enlace interno del archivo (requiere sesión del panel). */
  mediaUrl: z.string().nullable(),
  createdAt: isoDateTimeSchema,
})

export const leadExportSchema = z.object({
  format: z.literal(LEAD_EXPORT_FORMAT),
  generatedAt: isoDateTimeSchema,
  /** Responsable del tratamiento (la inmobiliaria). */
  controller: z.object({ id: uuidSchema, name: z.string() }),
  lead: leadSchema,
  /** Resumen y perfil que guarda el asistente (null si no hay). */
  assistantMemory: z
    .object({
      summary: z.string().nullable(),
      profile: z.record(z.string(), z.unknown()),
      updatedAt: isoDateTimeSchema,
    })
    .nullable(),
  /** notas del equipo sobre esta persona, con quién las escribió y cuándo. */
  teamNotes: z
    .array(
      z.object({
        id: uuidSchema,
        body: z.string(),
        authorName: z.string(),
        createdAt: isoDateTimeSchema,
      }),
    )
    .default([]),
  conversations: z.array(
    z.object({
      id: uuidSchema,
      status: z.string(),
      startedAt: isoDateTimeSchema,
      endedAt: isoDateTimeSchema.nullable(),
      messages: z.array(exportMessageSchema),
    }),
  ),
  appointments: z.array(
    z.object({
      id: uuidSchema,
      propertyId: uuidSchema.nullable(),
      propertyTitle: z.string().nullable(),
      scheduledAt: isoDateTimeSchema,
      status: z.string(),
      notes: z.string().nullable(),
      createdAt: isoDateTimeSchema,
    }),
  ),
  escalations: z.array(
    z.object({
      id: uuidSchema,
      ticketNumber: z.string().nullable(),
      reason: z.string(),
      reasonDetail: z.string().nullable(),
      status: z.string(),
      resolutionNotes: z.string().nullable(),
      createdAt: isoDateTimeSchema,
    }),
  ),
  propertyViews: z.array(
    z.object({
      propertyId: uuidSchema,
      propertyTitle: z.string(),
      viewedAt: isoDateTimeSchema,
      source: z.string(),
      notes: z.string().nullable(),
    }),
  ),
  /** Otras identidades del mismo cliente unidas a este lead (fusión entre canales). */
  linkedIdentities: z.array(
    z.object({
      channel: z.enum(CHANNEL_TYPES),
      phone: z.string().nullable(),
      channelHandle: z.string().nullable(),
      name: z.string().nullable(),
      linkedAt: isoDateTimeSchema,
    }),
  ),
  consents: z.array(consentRecordSchema),
  dataRequests: z.array(dataRequestSchema),
})
export type LeadExport = z.infer<typeof leadExportSchema>
