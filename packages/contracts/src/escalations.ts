import { z } from 'zod'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalText,
  paginationQuerySchema,
  queryListSchema,
  sortOrderSchema,
  userRefSchema,
  uuidSchema,
} from './common'
import {
  ESCALATION_CATEGORIES,
  ESCALATION_ORIGINS,
  ESCALATION_PRIORITIES,
  ESCALATION_STATUSES,
} from './enums'

/*
 * Escalaciones a humano (tickets `ESC-00001` por tenant).
 *   GET    /v1/escalations                       EscalationListQuery → Paginated<EscalationListItem>
 *   GET    /v1/escalations/:id                   → EscalationDetail
 *   POST   /v1/escalations                       EscalationCreateInput → 201 EscalationCreateResult (escalations:manage)
 *          Deduplicación (como v1 create-escalation): si el lead ya tiene una escalación open/in_progress
 *          con el MISMO motivo, se agrega una entrada a `history`, se sube la prioridad si la nueva es
 *          mayor y se responde 200 con `deduplicated: true` (también si se pierde la carrera del índice único).
 *   PATCH  /v1/escalations/:id                   EscalationUpdateInput → EscalationDetail
 *   POST   /v1/escalations/:id/assign            EscalationAssignInput → EscalationDetail
 *          (open → in_progress; un admin puede reasignar una in_progress)
 *   POST   /v1/escalations/:id/resolve           EscalationResolveInput → EscalationDetail
 *          (in_progress → resolved; el asignado o un admin)
 *   POST   /v1/escalations/:id/close             EscalationCloseInput → EscalationDetail (resolved → closed)
 *   POST   /v1/escalations/:id/reopen            EscalationNoteInput → EscalationDetail (resolved|closed → open)
 *   POST   /v1/escalations/:id/notes             EscalationNoteInput → EscalationDetail (entrada en history)
 *   GET    /v1/escalations/:id/attachments       → { items: EscalationAttachment[] }
 *   POST   /v1/escalations/:id/attachments       multipart `file` (imagen/PDF ≤ 10 MB) → 201 EscalationAttachment (E-1)
 *   DELETE /v1/escalations/:id/attachments/:attachmentId → Deleted
 * Transición inválida → 409 INVALID_STATE. Toda acción agrega una entrada a `history`.
 * Tiempo real: `escalation.created` / `escalation.updated` (realtime.ts).
 */

export const escalationStatusSchema = z.enum(ESCALATION_STATUSES)
export const escalationPrioritySchema = z.enum(ESCALATION_PRIORITIES)
export const escalationOriginSchema = z.enum(ESCALATION_ORIGINS)
export const escalationCategorySchema = z.enum(ESCALATION_CATEGORIES, {
  message: 'Selecciona una categoría',
})

export const ESCALATION_STATUS_LABELS: Record<(typeof ESCALATION_STATUSES)[number], string> = {
  open: 'Abierta',
  in_progress: 'En gestión',
  resolved: 'Resuelta',
  closed: 'Cerrada',
}
export const ESCALATION_PRIORITY_LABELS: Record<(typeof ESCALATION_PRIORITIES)[number], string> = {
  normal: 'Normal',
  high: 'Alta',
  critical: 'Crítica',
}
export const ESCALATION_CATEGORY_LABELS: Record<(typeof ESCALATION_CATEGORIES)[number], string> = {
  plomeria: 'Plomería',
  electricidad: 'Electricidad',
  estructura: 'Estructura',
  cerrajeria: 'Cerrajería',
  fumigacion: 'Fumigación',
  electrodomesticos: 'Electrodomésticos',
  otro: 'Otro',
}
/** Motivos que envía el bot (`reason`) → texto para la UI. */
export const ESCALATION_REASON_LABELS: Record<string, string> = {
  user_request: 'Solicitud del cliente',
  complex_question: 'Pregunta compleja',
  complaint: 'Queja',
  negotiation: 'Negociación de precio',
  timeout: 'Sin respuesta a tiempo',
  frustration: 'Cliente frustrado',
  closing: 'Fase de cierre',
  unanswered: 'Preguntas sin responder',
  other: 'Otro motivo',
  assistant_paused: 'Empleado IA en pausa (posible bot ajeno o abuso)',
}
/** Motivos heredados (v1, seed, comandos) fuera de los códigos estables. */
export const LEGACY_ESCALATION_REASON_TEXT: Record<string, string> = {
  cliente_solicita_humano: 'El cliente pidió hablar con una persona',
  solicitud_humano: 'El cliente pidió hablar con una persona',
  mantenimiento: 'Mantenimiento',
  queja: 'Queja',
  viaje: 'Viaje',
  manual: 'Escalación manual',
  owner_unavailable: 'Propietario no disponible',
}

/**
 * Motivo legible de una escalación (para títulos generados por la API): código conocido o
 * heredado → texto en español; otro código snake_case → humanizado; texto libre → tal cual.
 */
export function escalationReasonText(reason: string | null | undefined): string {
  const v = reason?.trim()
  if (!v) return 'Sin motivo'
  const key = v.toLowerCase()
  const known = ESCALATION_REASON_LABELS[key] ?? LEGACY_ESCALATION_REASON_TEXT[key]
  if (known) return known
  if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(v)) return v
  const words = v.replace(/_+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export const ESCALATION_HISTORY_ACTIONS = [
  'created',
  'updated',
  'assigned',
  'resolved',
  'closed',
  'reopened',
  'note',
  'priority_raised',
  'deduplicated',
  'attachment_added',
  'attachment_removed',
] as const

/** Entrada de `escalations.history` (jsonb, snake_case). */
export const escalationHistoryEntrySchema = z.object({
  at: isoDateTimeSchema,
  action: z.enum(ESCALATION_HISTORY_ACTIONS),
  /** Usuario que actuó; null = sistema/bot. */
  by: uuidSchema.nullable(),
  by_name: z.string().nullable().optional(),
  /** Foto actual de quien actuó (la agrega la API al leer, no se guarda en el historial). */
  by_avatar_url: z.string().nullable().optional(),
  from_status: escalationStatusSchema.nullable().optional(),
  to_status: escalationStatusSchema.nullable().optional(),
  note: z.string().nullable().optional(),
  changes: z.record(z.string(), z.unknown()).optional(),
})
export type EscalationHistoryEntry = z.infer<typeof escalationHistoryEntrySchema>

export const escalationCreateSchema = z
  .object({
    propertyId: uuidSchema.nullable().optional(),
    leadId: uuidSchema.nullable().optional(),
    conversationId: uuidSchema.nullable().optional(),
    problemCategory: escalationCategorySchema.nullable().optional(),
    reason: z.string().trim().min(5, 'La descripción del problema es obligatoria').max(500),
    reasonDetail: optionalText(5000),
    priority: escalationPrioritySchema.default('normal'),
    assignedTo: uuidSchema.nullable().optional(),
    reporterName: optionalText(120),
    /** Proveedor/propietario relacionado (`owners.id`). */
    providerId: uuidSchema.nullable().optional(),
  })
  .refine((v) => Boolean(v.propertyId || v.leadId), {
    message: 'Indica el inmueble o el lead relacionado',
    path: ['propertyId'],
  })
export type EscalationCreateInput = z.infer<typeof escalationCreateSchema>

export const escalationUpdateSchema = z
  .object({
    priority: escalationPrioritySchema,
    problemCategory: escalationCategorySchema.nullable(),
    reasonDetail: optionalText(5000),
    reporterName: optionalText(120),
    providerId: uuidSchema.nullable(),
    propertyId: uuidSchema.nullable(),
  })
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type EscalationUpdateInput = z.infer<typeof escalationUpdateSchema>

export const escalationAssignSchema = z.object({
  /** Por defecto, el usuario actual. */
  userId: uuidSchema.optional(),
})
export type EscalationAssignInput = z.infer<typeof escalationAssignSchema>

export const escalationResolveSchema = z.object({
  /** la nota es opcional («Marcar como resuelta» en un clic). */
  resolutionNotes: z.string().trim().max(5000).optional(),
  /** Reactivar el bot en la conversación de la escalación (si estaba en pausa). */
  unpauseBot: z.boolean().default(false),
})
export type EscalationResolveInput = z.infer<typeof escalationResolveSchema>

export const escalationCloseSchema = z.object({
  resolutionNotes: z.string().trim().min(1, 'Agrega una nota de cierre').max(5000),
})
export type EscalationCloseInput = z.infer<typeof escalationCloseSchema>

export const escalationNoteSchema = z.object({
  note: z.string().trim().min(1, 'Escribe una nota').max(5000),
})
export type EscalationNoteInput = z.infer<typeof escalationNoteSchema>

export const escalationListQuerySchema = paginationQuerySchema.extend({
  status: queryListSchema(escalationStatusSchema).optional(),
  priority: escalationPrioritySchema.optional(),
  assignedTo: z.union([uuidSchema, z.literal('me'), z.literal('unassigned')]).optional(),
  problemCategory: escalationCategorySchema.optional(),
  origin: escalationOriginSchema.optional(),
  propertyId: uuidSchema.optional(),
  leadId: uuidSchema.optional(),
  /** Ticket, motivo o nombre del reportante. */
  search: z.string().trim().max(100).optional(),
  /** Rango sobre `createdAt`. */
  dateFrom: isoDateTimeSchema.optional(),
  dateTo: isoDateTimeSchema.optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'priority']).default('createdAt'),
  order: sortOrderSchema.default('desc'),
})
export type EscalationListQuery = z.infer<typeof escalationListQuerySchema>

const leadRefSchema = z.object({
  id: uuidSchema,
  name: z.string().nullable(),
  /** Null en leads de Instagram/Messenger sin teléfono. */
  phone: z.string().nullable(),
  /** Foto guardada del cliente; null sin foto o si el rol no ve contactos. */
  avatarUrl: z.string().nullable().default(null),
})
const propertyRefSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  address: z.string().nullable(),
  propertyCode: z.string().nullable(),
})
const providerRefSchema = z.object({ id: uuidSchema, name: z.string(), phone: z.string() })

export const escalationSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  ticketNumber: z.string().nullable(),
  leadId: uuidSchema.nullable(),
  conversationId: uuidSchema.nullable(),
  propertyId: uuidSchema.nullable(),
  providerId: uuidSchema.nullable(),
  reason: z.string(),
  reasonDetail: z.string().nullable(),
  problemCategory: escalationCategorySchema.nullable(),
  priority: escalationPrioritySchema,
  status: escalationStatusSchema,
  origin: escalationOriginSchema,
  reporterName: z.string().nullable(),
  assignedTo: uuidSchema.nullable(),
  assignedAt: isoDateTimeSchema.nullable(),
  resolvedAt: isoDateTimeSchema.nullable(),
  closedAt: isoDateTimeSchema.nullable(),
  resolutionNotes: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Escalation = z.infer<typeof escalationSchema>

export const escalationListItemSchema = escalationSchema.extend({
  lead: leadRefSchema.nullable(),
  property: propertyRefSchema.nullable(),
  assignedUser: userRefSchema.nullable(),
  attachmentsCount: z.number().int().nonnegative(),
})
export type EscalationListItem = z.infer<typeof escalationListItemSchema>

export const escalationAttachmentSchema = z.object({
  id: uuidSchema,
  escalationId: uuidSchema,
  fileUrl: z.string(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  uploadedBy: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
})
export type EscalationAttachment = z.infer<typeof escalationAttachmentSchema>

export const ESCALATION_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const ESCALATION_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const

export const escalationDetailSchema = escalationListItemSchema.extend({
  lead: leadRefSchema
    .extend({ email: z.string().nullable(), preferences: z.record(z.string(), z.unknown()) })
    .nullable(),
  provider: providerRefSchema.nullable(),
  conversation: z.object({ id: uuidSchema, status: z.string(), botPaused: z.boolean() }).nullable(),
  attachments: z.array(escalationAttachmentSchema),
  history: z.array(escalationHistoryEntrySchema),
  /** Últimos mensajes (hasta 20, el más antiguo primero) de la conversación de la escalación. */
  recentMessages: z.array(
    z.object({
      id: uuidSchema,
      role: z.enum(['user', 'assistant', 'system']),
      content: z.string(),
      createdAt: isoDateTimeSchema,
    }),
  ),
})
export type EscalationDetail = z.infer<typeof escalationDetailSchema>

/** Respuesta de `POST /v1/escalations` (201 nueva · 200 deduplicada). */
export const escalationCreateResultSchema = escalationDetailSchema.extend({
  deduplicated: z.boolean(),
})
export type EscalationCreateResult = z.infer<typeof escalationCreateResultSchema>
