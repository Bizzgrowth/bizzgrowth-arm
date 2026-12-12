import { z } from 'zod'
import {
  hasSomeKey,
  isoDateTimeSchema,
  NOTHING_TO_UPDATE_CHECK,
  optionalEmailSchema,
  optionalText,
  paginationQuerySchema,
  phoneE164Schema,
  queryListSchema,
  sortOrderSchema,
  userRefSchema,
  uuidSchema,
} from './common'
import { leadDataRequestBadgeSchema } from './data-rights'
import {
  CHANNEL_TYPES,
  LEAD_NAME_SOURCES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_URGENCIES,
  OPERATION_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
} from './enums'
import {
  leadHandledBySchema,
  leadHandlerFilterSchema,
  leadHandlerPersonSchema,
  leadStatusChangeSchema,
} from './lead-activity'
import {
  leadCloseSuggestionFilterSchema,
  leadCloseSuggestionSchema,
  leadVerificationFilterSchema,
  leadVerificationSignalSchema,
} from './lead-review'

/*
 * Leads (prospectos) y su relación con propiedades vistas.
 *   GET    /v1/leads                           LeadListQuery → Paginated<LeadListItem>
 *   GET    /v1/leads/board                     LeadBoardQuery → LeadBoard (totales por estado; con
 *                                              perColumn=1 la web lo usa para los conteos del filtro)
 *   GET    /v1/leads/:id                       → LeadDetail
 *   POST   /v1/leads                           LeadCreateInput → 201 LeadDetail  (leads:write; 409 si el teléfono existe;
 *                                              exige `dataAuthorization: true`, queda como evidencia)
 *   PATCH  /v1/leads/:id                       LeadUpdateInput → LeadDetail
 *   PATCH  /v1/leads/:id/status                LeadStatusMoveInput → LeadDetail  (mover en el kanban)
 *   DELETE /v1/leads/:id                       → Deleted (admin)
 *   POST   /v1/leads/:id/bot/pause             BotPauseInput → BotPauseResult (pausa conversaciones activas)
 *   POST   /v1/leads/:id/bot/resume            → BotPauseResult
 *   GET    /v1/leads/:id/property-views        → { items: LeadPropertyView[] }
 *   POST   /v1/leads/:id/property-views        LeadPropertyViewInput → 201 LeadPropertyView (upsert)
 *   DELETE /v1/leads/:id/property-views/:propertyId → Deleted
 *   GET    /v1/leads/:id/conversations         → { items: Conversation[] }  (ver conversations.ts)
 *   GET    /v1/leads/:id/avatar?size=thumb|full&v= → WebP de la foto de perfil (solo
 *                                              lectura y API keys: 404, como en la Bandeja)
 *
 * `preferences` es un documento JSON con claves snake_case (compartido con el bot-gateway).
 */

export const leadStatusSchema = z.enum(LEAD_STATUSES)
export const leadSourceSchema = z.enum(LEAD_SOURCES)

export const LEAD_STATUS_LABELS: Record<(typeof LEAD_STATUSES)[number], string> = {
  new: 'Nuevo',
  qualified: 'Calificado',
  contacted: 'Contactado',
  interested: 'Interesado',
  negotiating: 'Negociando',
  won: 'Ganado',
  lost: 'Perdido',
}
export const LEAD_SOURCE_LABELS: Record<(typeof LEAD_SOURCES)[number], string> = {
  whatsapp: 'WhatsApp',
  web: 'Web',
  manual: 'Manual',
  referral: 'Referido',
  instagram: 'Instagram',
  messenger: 'Messenger',
  advisor: 'Iniciado por asesor',
}

/**
 * Canal por el que se atiende al lead. WhatsApp: identidad = teléfono. Instagram/Messenger:
 * identidad = id del remitente en Meta (IGSID/PSID, único por tenant y canal); el teléfono es
 * opcional (el asistente lo pide si el cliente quiere que lo llamen). Un mismo cliente que
 * escribe por dos canales queda como DOS leads (no se fusionan automáticamente).
 */
export const leadChannelSchema = z.enum(CHANNEL_TYPES)
export type LeadChannel = z.infer<typeof leadChannelSchema>

/** `leads.preferences` (jsonb, snake_case). Todas las claves son opcionales. */
export const leadPreferencesSchema = z.object({
  property_type: z.array(z.enum(PROPERTY_TYPES)).optional(),
  operation_type: z.enum(OPERATION_TYPES).optional(),
  budget_min: z.number().min(0).optional(),
  budget_max: z.number().min(0).optional(),
  bedrooms_min: z.number().int().min(0).optional(),
  zones: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  city: z.string().trim().max(120).optional(),
  urgency: z.enum(LEAD_URGENCIES).optional(),
})
export type LeadPreferences = z.infer<typeof leadPreferencesSchema>

const leadFields = {
  phone: phoneE164Schema,
  name: optionalText(120),
  email: optionalEmailSchema,
  status: leadStatusSchema,
  score: z.number().int().min(0).max(100),
  source: leadSourceSchema,
  assignedTo: uuidSchema.nullable(),
  notes: optionalText(10_000),
  tags: z.array(z.string().trim().min(1).max(40)).max(30),
  preferences: leadPreferencesSchema,
}

/** mensaje si falta la declaración de autorización del titular (API y formulario). */
export const LEAD_DATA_AUTHORIZATION_MESSAGE =
  'Confirma que tienes la autorización del titular para tratar sus datos'

export const leadCreateSchema = z.object({
  ...leadFields,
  status: leadStatusSchema.default('new'),
  score: leadFields.score.default(0),
  source: leadSourceSchema.default('manual'),
  assignedTo: leadFields.assignedTo.optional(),
  tags: leadFields.tags.default([]),
  preferences: leadPreferencesSchema.default({}),
  /**
   * (Ley 1581 art. 9; Decreto 1377 art. 8): quien registra al cliente declara que la
   * inmobiliaria tiene su autorización. Queda como evidencia (`manual_entry`, canal panel/api).
   */
  dataAuthorization: z.literal(true, { error: LEAD_DATA_AUTHORIZATION_MESSAGE }),
})
export type LeadCreateInput = z.infer<typeof leadCreateSchema>

export const leadUpdateSchema = z
  .object(leadFields)
  .partial()
  .refine(hasSomeKey, NOTHING_TO_UPDATE_CHECK)
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>

/** Mover una tarjeta del kanban. */
export const leadStatusMoveSchema = z.object({ status: leadStatusSchema })
export type LeadStatusMoveInput = z.infer<typeof leadStatusMoveSchema>

export const LEAD_SORT_FIELDS = [
  'lastContactAt',
  'createdAt',
  'updatedAt',
  'score',
  'name',
] as const

export const leadListQuerySchema = paginationQuerySchema.extend({
  /** Uno o varios estados: `status=new,qualified`. */
  status: queryListSchema(leadStatusSchema).optional(),
  source: leadSourceSchema.optional(),
  /** Canal de atención (WhatsApp, Instagram, Messenger). */
  channel: leadChannelSchema.optional(),
  /** uuid de usuario, `me` (yo) o `unassigned` (sin asignar). */
  assignedTo: z.union([uuidSchema, z.literal('me'), z.literal('unassigned')]).optional(),
  /** Nombre, teléfono o correo (parametrizado; v1 interpolaba el texto en el filtro). */
  search: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(40).optional(),
  scoreMin: z.coerce.number().int().min(0).max(100).optional(),
  createdFrom: isoDateTimeSchema.optional(),
  createdTo: isoDateTimeSchema.optional(),
  /** Rango de último contacto (aditivo F4a.3). */
  lastContactFrom: isoDateTimeSchema.optional(),
  lastContactTo: isoDateTimeSchema.optional(),
  /** solo verificados o solo sin verificar ("Me interesa" del portal sin señal real). */
  verification: leadVerificationFilterSchema.optional(),
  /** solo los que tienen una sugerencia de cierre del asistente por revisar. */
  closeSuggestion: leadCloseSuggestionFilterSchema.optional(),
  /** quién lo atiende (solo el Empleado IA, solo personas o ambos). */
  handledBy: leadHandlerFilterSchema.optional(),
  sort: z.enum(LEAD_SORT_FIELDS).default('lastContactAt'),
  order: sortOrderSchema.default('desc'),
})
export type LeadListQuery = z.infer<typeof leadListQuerySchema>

export const leadSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  /**
   * Null en leads de Instagram/Messenger que aún no dieron su teléfono y en los de WhatsApp con
   * el número oculto (`phoneHidden`).
   */
  phone: z.string().nullable(),
  /**
   * cliente de WhatsApp que escribe con el número oculto (LID de WhatsApp o nombre de
   * usuario de Meta). El asistente lo reconoce igual; el panel muestra «Número oculto por
   * WhatsApp» y el asesor puede escribir el número si lo obtiene por otra vía. El identificador
   * interno NUNCA sale de la API (no sirve para llamar).
   */
  phoneHidden: z.boolean().default(false),
  /** Canal de atención; la API siempre lo envía (opcional por compatibilidad). */
  channel: leadChannelSchema.default('whatsapp'),
  /** `@usuario` de Instagram o el nombre de usuario de WhatsApp (si Meta lo entrega). */
  channelHandle: z.string().nullable().default(null),
  /** Nombre que dio el cliente o escribió el equipo (nunca el del perfil). */
  name: z.string().nullable(),
  /** origen de `name` (`client`, `agent`, `import`). */
  nameSource: z.enum(LEAD_NAME_SOURCES).nullable().default(null),
  /**
   * nombre del perfil de WhatsApp/Instagram/Messenger («Nombre en WhatsApp»). Solo para el
   * equipo: el asistente no lo usa (puede ser un apodo o algo ofensivo).
   */
  profileName: z.string().nullable().default(null),
  email: z.string().nullable(),
  status: leadStatusSchema,
  score: z.number().int(),
  preferences: leadPreferencesSchema,
  assignedTo: uuidSchema.nullable(),
  source: leadSourceSchema,
  tags: z.array(z.string()),
  notes: z.string().nullable(),
  lastContactAt: isoDateTimeSchema.nullable(),
  conversationSummary: z.string().nullable(),
  /**
   * Lo creó el bot cuando el mes ya había superado el límite de leads del plan: no se
   * bloquea (no se pierde el cliente), se marca, cuenta en el uso y se avisa al administrador.
   */
  overPlan: z.boolean().default(false),
  /**
   * false = "Me interesa" del portal sin señal real todavía (no cuenta en las métricas).
   * Pasa a true cuando el cliente escribe por WhatsApp, confirma una cita o un asesor lo valida.
   */
  verified: z.boolean().default(true),
  verifiedAt: isoDateTimeSchema.nullable().default(null),
  verifiedVia: leadVerificationSignalSchema.nullable().default(null),
  /**
   * true = CONTACTO, todavía no es lead: el equipo le escribió primero (chat nuevo de la
   * Bandeja o desde el celular de la línea) y la persona aún no responde. No aparece en Leads,
   * tablero, dashboard, reportes ni uso del plan; solo en la Bandeja y en su ficha (si se abre).
   * Pasa a lead (`leadSince`) con su primer mensaje.
   */
  isContact: z.boolean().default(false),
  /** desde cuándo es lead (null mientras sea contacto). */
  leadSince: isoDateTimeSchema.nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type Lead = z.infer<typeof leadSchema>

export const leadListItemSchema = leadSchema.extend({
  assignedUser: userRefSchema.nullable(),
  /** Alguna conversación activa con el bot en pausa. */
  botPaused: z.boolean(),
  /** Tiene escalaciones críticas abiertas (columna "Urgente" del kanban). */
  hasCriticalEscalation: z.boolean(),
  /** sugerencia de cierre del asistente pendiente de revisión (null si no hay). */
  closeSuggestion: leadCloseSuggestionSchema.nullable().default(null),
  /** consulta o reclamo del titular en trámite (leyenda del art. 15; null si no hay). */
  dataRequest: leadDataRequestBadgeSchema.nullable().default(null),
  /** visitas a las que no asistió (calculado, no guardado). */
  noShowCount: z.number().int().min(0).default(0),
  /** llegó al tope del nodo Recordatorios (`no_show_alert_after`): insignia en la tarjeta. */
  noShowAlert: z.boolean().default(false),
  /**
   * miniatura versionada de la foto de perfil guardada (`/v1/leads/:id/avatar?v=…`); null
   * sin foto y SIEMPRE para solo lectura y las API keys (dato de contacto, como en la Bandeja).
   */
  avatarUrl: z.string().nullable().default(null),
  /** quién lo atiende según los mensajes salientes (null = nadie le ha respondido). */
  handledBy: leadHandledBySchema.nullable().default(null),
  /** último cambio de estado (null = anterior al registro o sin dato). */
  statusChange: leadStatusChangeSchema.nullable().default(null),
})
export type LeadListItem = z.infer<typeof leadListItemSchema>

/** Puntaje calculado (v1 lo hacía en el cliente; aquí la API lo calcula). */
export const leadScoreBreakdownSchema = z.object({
  value: z.number().int().min(0).max(100),
  label: z.enum(['Muy alto', 'Alto', 'Medio', 'Bajo', 'Muy bajo']),
  parts: z.object({
    stage: z.number().int(),
    propertyViews: z.number().int(),
    appointments: z.number().int(),
    profile: z.number().int(),
    recency: z.number().int(),
  }),
})
export type LeadScoreBreakdown = z.infer<typeof leadScoreBreakdownSchema>

export const leadDetailSchema = leadListItemSchema.extend({
  computedScore: leadScoreBreakdownSchema,
  counts: z.object({
    conversations: z.number().int().nonnegative(),
    appointments: z.number().int().nonnegative(),
    propertyViews: z.number().int().nonnegative(),
    openEscalations: z.number().int().nonnegative(),
  }),
  /** personas del equipo que le respondieron (más respuestas primero). */
  handlers: z.array(leadHandlerPersonSchema).default([]),
})
export type LeadDetail = z.infer<typeof leadDetailSchema>

export const leadBoardQuerySchema = z.object({
  assignedTo: z.union([uuidSchema, z.literal('me'), z.literal('unassigned')]).optional(),
  search: z.string().trim().max(100).optional(),
  /** Filtro por origen (5.5). */
  source: leadSourceSchema.optional(),
  /** Filtro por canal de atención. */
  channel: leadChannelSchema.optional(),
  /** verificados / sin verificar (mismos conteos que el listado). */
  verification: leadVerificationFilterSchema.optional(),
  /** solo con sugerencia de cierre pendiente. */
  closeSuggestion: leadCloseSuggestionFilterSchema.optional(),
  /** quién lo atiende (mismos conteos que el listado). */
  handledBy: leadHandlerFilterSchema.optional(),
  /** Solo estas columnas (`?status=new,qualified`); las demás vuelven con total 0 y sin tarjetas. */
  status: queryListSchema(leadStatusSchema).optional(),
  /** Tarjetas por columna (las más recientes). */
  perColumn: z.coerce.number().int().min(1).max(200).default(50),
})
export type LeadBoardQuery = z.infer<typeof leadBoardQuerySchema>

export const leadBoardSchema = z.object({
  columns: z.array(
    z.object({
      status: leadStatusSchema,
      total: z.number().int().nonnegative(),
      items: z.array(leadListItemSchema),
    }),
  ),
  /** Leads con escalaciones críticas abiertas. */
  urgent: z.array(leadListItemSchema),
})
export type LeadBoard = z.infer<typeof leadBoardSchema>

export const botPauseSchema = z.object({
  /** `manual` (por defecto) evita la reanudación automática a las 24 h. */
  reason: z.string().trim().min(1).max(200).default('manual'),
})
export type BotPauseInput = z.infer<typeof botPauseSchema>

export const botPauseResultSchema = z.object({
  leadId: uuidSchema,
  botPaused: z.boolean(),
  conversationsAffected: z.number().int().nonnegative(),
})
export type BotPauseResult = z.infer<typeof botPauseResultSchema>

export const LEAD_VIEW_SOURCES = ['manual', 'whatsapp_bot', 'catalog'] as const

export const leadPropertyViewInputSchema = z.object({
  propertyId: uuidSchema,
  source: z.enum(LEAD_VIEW_SOURCES).default('manual'),
  notes: optionalText(1000),
})
export type LeadPropertyViewInput = z.infer<typeof leadPropertyViewInputSchema>

export const leadPropertyViewSchema = z.object({
  id: uuidSchema,
  leadId: uuidSchema,
  propertyId: uuidSchema,
  viewedAt: isoDateTimeSchema,
  source: z.string(),
  notes: z.string().nullable(),
  property: z.object({
    id: uuidSchema,
    title: z.string(),
    address: z.string().nullable(),
    price: z.number(),
    rentPrice: z.number().nullable(),
    images: z.array(z.string()),
    operationType: z.enum(OPERATION_TYPES),
    status: z.enum(PROPERTY_STATUSES),
  }),
})
export type LeadPropertyView = z.infer<typeof leadPropertyViewSchema>

// --- Fusión manual de leads entre canales ----------------------------------------
/*
 *   POST /v1/leads/:id/merge/preview  LeadMergePreviewInput → LeadMergePreview (leads:delete; no escribe)
 *   POST /v1/leads/:id/merge          LeadMergeInput        → LeadMergeResult  (leads:delete)
 *   GET  /v1/leads/:id/merges         → { items: LeadMergeHistoryItem[] }      (leads:read)
 *
 * `:id` = lead que se CONSERVA (principal); `sourceLeadId` = el que se une a él y desaparece.
 * Nunca automática: exige `confirm: true` y queda en la auditoría (`lead.merged`). El
 * historial, la memoria del asistente, las citas, las escalaciones y las propiedades vistas
 * pasan al principal; la identidad de canal del fusionado (teléfono o @usuario) queda como alias:
 * si vuelve a escribir por ese canal, lo atiende el mismo lead. No se puede deshacer.
 */

export const leadMergePreviewInputSchema = z.object({ sourceLeadId: uuidSchema })
export type LeadMergePreviewInput = z.infer<typeof leadMergePreviewInputSchema>

export const leadMergeInputSchema = z.object({
  sourceLeadId: uuidSchema,
  /** Confirmación explícita del usuario (la fusión no se puede deshacer). */
  confirm: z.literal(true, { error: 'Confirma la unión de los dos clientes' }),
})
export type LeadMergeInput = z.infer<typeof leadMergeInputSchema>

/** Lo que se mueve del lead fusionado al principal. */
export const leadMergeCountsSchema = z.object({
  conversations: z.number().int().nonnegative(),
  messages: z.number().int().nonnegative(),
  appointments: z.number().int().nonnegative(),
  escalations: z.number().int().nonnegative(),
  propertyViews: z.number().int().nonnegative(),
  /** El fusionado tenía memoria del asistente (perfil/resumen) que se une a la del principal. */
  memory: z.boolean(),
})
export type LeadMergeCounts = z.infer<typeof leadMergeCountsSchema>

export const leadMergeSideSchema = z.object({
  id: uuidSchema,
  name: z.string().nullable(),
  phone: z.string().nullable(),
  channel: leadChannelSchema,
  channelHandle: z.string().nullable(),
  status: leadStatusSchema,
  score: z.number().int(),
  createdAt: isoDateTimeSchema,
  lastContactAt: isoDateTimeSchema.nullable(),
})
export type LeadMergeSide = z.infer<typeof leadMergeSideSchema>

export const leadMergePreviewSchema = z.object({
  target: leadMergeSideSchema,
  source: leadMergeSideSchema,
  moves: leadMergeCountsSchema,
  /** Avisos para el diálogo (p. ej. "los dos tienen asesor asignado distinto"). */
  warnings: z.array(z.string()),
})
export type LeadMergePreview = z.infer<typeof leadMergePreviewSchema>

export const leadMergeResultSchema = z.object({
  leadId: uuidSchema,
  mergedLeadId: uuidSchema,
  moved: leadMergeCountsSchema,
})
export type LeadMergeResult = z.infer<typeof leadMergeResultSchema>

export const leadMergeHistoryItemSchema = z.object({
  id: uuidSchema,
  mergedLeadId: uuidSchema,
  mergedName: z.string().nullable(),
  channel: leadChannelSchema,
  channelHandle: z.string().nullable(),
  phone: z.string().nullable(),
  mergedBy: z.string().nullable(),
  mergedAt: isoDateTimeSchema,
  moved: leadMergeCountsSchema.partial(),
})
export type LeadMergeHistoryItem = z.infer<typeof leadMergeHistoryItemSchema>
