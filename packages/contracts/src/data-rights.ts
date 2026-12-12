import { z } from 'zod'
import { addColombianBusinessDays } from './business-days'
import {
  isoDateSchema,
  isoDateTimeSchema,
  optionalText,
  paginationQuerySchema,
  uuidSchema,
} from './common'

/*
 * DERECHOS DE LOS TITULARES (Ley 1581 de 2012, arts. 8, 14 y 15; Decreto 1377 de 2013).
 * Cada consulta o reclamo que presenta un cliente (titular) queda como una SOLICITUD con su
 * fecha de recibo y su vencimiento en días hábiles colombianos; mientras está abierta, el lead
 * muestra la leyenda "Reclamo en trámite" / "Consulta en trámite" (art. 15 num. 2).
 *
 *   GET  /v1/data-requests                  DataRequestListQuery → Paginated<DataRequest> (leads:read)
 *   GET  /v1/leads/:id/data-requests        → { items: DataRequest[] }                    (leads:read)
 *   POST /v1/leads/:id/data-requests        DataRequestCreateInput → 201 DataRequest      (leads:write)
 *   POST /v1/data-requests/:id/extend       DataRequestExtendInput → DataRequest          (leads:write)
 *   POST /v1/data-requests/:id/close        DataRequestCloseInput → DataRequest           (leads:write)
 *   GET  /v1/leads/:id/export               → LeadExport (JSON de todo lo del titular)    (leads:export, admin)
 *   POST /v1/leads/:id/suppress             LeadSuppressInput → LeadSuppressResult        (leads:delete, admin)
 *
 * Los pedidos por chat ("no autorizo", "borren mis datos") crean la solicitud solos (origen
 * `chat`), registran la revocatoria y excluyen el contacto; ver messaging/data-rights.
 */

/** Consulta (art. 14: conocer los datos) o reclamo (art. 15: corregir, actualizar, suprimir, revocar). */
export const DATA_REQUEST_KINDS = ['query', 'claim'] as const
export type DataRequestKind = (typeof DATA_REQUEST_KINDS)[number]

export const DATA_REQUEST_TOPICS = [
  'access',
  'update',
  'rectification',
  'suppression',
  'revocation',
  'proof',
  'other',
] as const
export type DataRequestTopic = (typeof DATA_REQUEST_TOPICS)[number]

/** Por dónde llegó la solicitud. */
export const DATA_REQUEST_CHANNELS = [
  'whatsapp',
  'instagram',
  'messenger',
  'email',
  'phone',
  'in_person',
  'web',
  'other',
] as const
export type DataRequestChannel = (typeof DATA_REQUEST_CHANNELS)[number]

export const DATA_REQUEST_STATUSES = ['open', 'closed'] as const
export type DataRequestStatus = (typeof DATA_REQUEST_STATUSES)[number]

/** `panel` = la registró una persona del equipo; `chat` = la detectó el pipeline de mensajes. */
export const DATA_REQUEST_ORIGINS = ['panel', 'chat'] as const
export type DataRequestOrigin = (typeof DATA_REQUEST_ORIGINS)[number]

/**
 * Términos legales en días hábiles: consulta 10 (+5 avisando al titular), reclamo 15 (+8
 * avisando) — arts. 14 y 15 de la Ley 1581 de 2012.
 */
export const DATA_REQUEST_TERMS: Readonly<
  Record<DataRequestKind, { days: number; extensionDays: number }>
> = {
  query: { days: 10, extensionDays: 5 },
  claim: { days: 15, extensionDays: 8 },
}

/** Vencimiento (AAAA-MM-DD) de una solicitud recibida en `receivedOn`. */
export function dataRequestDueOn(
  kind: DataRequestKind,
  receivedOn: string,
  extended = false,
): string {
  const t = DATA_REQUEST_TERMS[kind]
  return addColombianBusinessDays(receivedOn, t.days + (extended ? t.extensionDays : 0))
}

/** Tema que corresponde a cada tipo por defecto (revocar/suprimir/corregir = reclamo). */
export const DATA_REQUEST_TOPIC_KIND: Readonly<Record<DataRequestTopic, DataRequestKind>> = {
  access: 'query',
  proof: 'query',
  update: 'claim',
  rectification: 'claim',
  suppression: 'claim',
  revocation: 'claim',
  other: 'query',
}

export const DATA_REQUEST_KIND_LABELS: Readonly<Record<DataRequestKind, string>> = {
  query: 'Consulta',
  claim: 'Reclamo',
}

export const DATA_REQUEST_TOPIC_LABELS: Readonly<Record<DataRequestTopic, string>> = {
  access: 'Conocer sus datos',
  update: 'Actualizar datos',
  rectification: 'Corregir datos',
  suppression: 'Suprimir (borrar) sus datos',
  revocation: 'Revocar la autorización',
  proof: 'Prueba de la autorización',
  other: 'Otra',
}

export const DATA_REQUEST_CHANNEL_LABELS: Readonly<Record<DataRequestChannel, string>> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'Correo',
  phone: 'Teléfono',
  in_person: 'En persona',
  web: 'Sitio web',
  other: 'Otro',
}

export const dataRequestKindSchema = z.enum(DATA_REQUEST_KINDS)
export const dataRequestTopicSchema = z.enum(DATA_REQUEST_TOPICS)
export const dataRequestChannelSchema = z.enum(DATA_REQUEST_CHANNELS)
export const dataRequestStatusSchema = z.enum(DATA_REQUEST_STATUSES)

export const dataRequestCreateSchema = z.object({
  kind: dataRequestKindSchema,
  topic: dataRequestTopicSchema,
  channel: dataRequestChannelSchema,
  /** Fecha de recibo (Bogotá). Si falta, hoy. No puede ser futura. */
  receivedOn: isoDateSchema.optional(),
  /** Detalle de lo pedido (sin copiar documentos de identidad). */
  notes: optionalText(2000),
})
export type DataRequestCreateInput = z.infer<typeof dataRequestCreateSchema>

export const dataRequestExtendSchema = z.object({
  /** Motivo de la prórroga que se informa al titular (art. 14/15: "expresando los motivos"). */
  reason: z.string().trim().min(3, 'Escribe el motivo').max(500),
})
export type DataRequestExtendInput = z.infer<typeof dataRequestExtendSchema>

export const dataRequestCloseSchema = z.object({
  /** Respuesta dada al titular (qué se hizo y cuándo se le informó). */
  resolution: z.string().trim().min(3, 'Escribe la respuesta dada al titular').max(2000),
})
export type DataRequestCloseInput = z.infer<typeof dataRequestCloseSchema>

export const dataRequestSchema = z.object({
  id: uuidSchema,
  /** Null si el lead ya no existe (p. ej. se suprimieron sus datos). */
  leadId: uuidSchema.nullable(),
  kind: dataRequestKindSchema,
  topic: dataRequestTopicSchema,
  channel: dataRequestChannelSchema,
  origin: z.enum(DATA_REQUEST_ORIGINS),
  status: dataRequestStatusSchema,
  receivedOn: isoDateSchema,
  dueOn: isoDateSchema,
  extendedAt: isoDateTimeSchema.nullable(),
  extensionReason: z.string().nullable(),
  notes: z.string().nullable(),
  resolution: z.string().nullable(),
  escalationId: uuidSchema.nullable(),
  createdBy: uuidSchema.nullable(),
  closedBy: uuidSchema.nullable(),
  closedAt: isoDateTimeSchema.nullable(),
  /** Días hábiles que faltan (0 = vence hoy; negativo = vencida). Null si está cerrada. */
  businessDaysLeft: z.number().int().nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type DataRequest = z.infer<typeof dataRequestSchema>

export const dataRequestListQuerySchema = paginationQuerySchema.extend({
  status: dataRequestStatusSchema.optional(),
  kind: dataRequestKindSchema.optional(),
})
export type DataRequestListQuery = z.infer<typeof dataRequestListQuerySchema>

/** Leyenda del lead mientras tiene una solicitud abierta (la que vence primero). */
export const leadDataRequestBadgeSchema = z.object({
  id: uuidSchema,
  kind: dataRequestKindSchema,
  topic: dataRequestTopicSchema,
  dueOn: isoDateSchema,
})
export type LeadDataRequestBadge = z.infer<typeof leadDataRequestBadgeSchema>

/* --- Supresión ------------------------------------------------------------------------------ */

/** Palabra que hay que escribir para suprimir (confirmación fuerte: no se puede deshacer). */
export const LEAD_SUPPRESS_CONFIRMATION = 'SUPRIMIR'

export const leadSuppressInputSchema = z.object({
  confirmation: z.literal(LEAD_SUPPRESS_CONFIRMATION, {
    error: `Escribe ${LEAD_SUPPRESS_CONFIRMATION} para confirmar`,
  }),
})
export type LeadSuppressInput = z.infer<typeof leadSuppressInputSchema>

export const leadSuppressResultSchema = z.object({
  leadId: uuidSchema,
  suppressed: z.literal(true),
  removed: z.object({
    conversations: z.number().int().nonnegative(),
    messages: z.number().int().nonnegative(),
    appointments: z.number().int().nonnegative(),
    escalations: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
    traces: z.number().int().nonnegative(),
  }),
  /** Identidades (teléfono / cuenta de Instagram o Messenger) que quedan excluidas con huella. */
  excludedIdentities: z.number().int().nonnegative(),
})
export type LeadSuppressResult = z.infer<typeof leadSuppressResultSchema>
