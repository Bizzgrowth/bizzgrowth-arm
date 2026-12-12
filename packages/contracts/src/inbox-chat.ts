import { z } from 'zod'
import { isoDateTimeSchema, phoneE164Schema, uuidSchema } from './common'
import { CHANNEL_TYPES, MESSAGE_ROLES, WHATSAPP_PROVIDERS } from './enums'
import { inboxItemSchema } from './inbox'
import { LEAD_DATA_AUTHORIZATION_MESSAGE } from './leads'

/*
 * Bandeja como WhatsApp Web, parte 2 (CANALES-Y-BANDEJA.md §14). Rutas (`modules/inbox/**`):
 *   POST   /v1/inbox/new-chat/check      NewChatCheckInput → NewChatCheck (NADA se guarda)
 *   POST   /v1/inbox/new-chat            NewChatInput → NewChatResult (201; CONTACTO + conversación
 *                                        se crean AL ENVIAR, con el asistente apagado; pasa
 *                                        a lead cuando la persona responde)
 *   GET    /v1/inbox/:id/profile         → ContactProfile (perfil del contacto según la vía)
 *   GET    /v1/inbox/:id/attachments     AttachmentsQuery → AttachmentsPage (multimedia,
 *                                        documentos o enlaces de esa conversación, por cursor)
 *   GET    /v1/inbox/:id/search          ConversationSearchQuery → ConversationSearch
 *   POST   /v1/conversations/:id/block   BlockInput → BlockResult (proveedor + CRM)
 *   DELETE /v1/conversations/:id/block   → BlockResult
 *   GET    /v1/inbox/blocked             BlockedQuery → { items: BlockedContact[] }
 *   DELETE /v1/inbox/blocked/:id         → BlockResult (desbloquear desde Configuración)
 * Permisos: comprobar, crear, bloquear y desbloquear `conversations:write`; perfil, adjuntos,
 * búsqueda y lista de bloqueados `conversations:read`. Teléfono, `channelHandle` y correo con la
 * MISMA redacción por rol que leads (FIELD_POLICY).
 */

/**
 * Resultado de comprobar un número antes de abrir un chat nuevo:
 *  - `ready`: tiene WhatsApp (verificado en el proveedor) y no hay chat con él.
 *  - `existing`: ya hay chat abierto con ese número (se abre ESE, no se duplica).
 *  - `no_whatsapp`: el proveedor dice que el número no tiene WhatsApp.
 *  - `unverifiable`: la vía no permite comprobarlo antes (API de Meta): se envía la plantilla y,
 *    si Meta responde que no tiene WhatsApp, no se crea nada.
 *  - `blocked`: el contacto está bloqueado en la bandeja.
 *  - `excluded`: está en contactos excluidos (pidió no ser contactado o revocó su autorización).
 *  - `no_line`: no hay ninguna línea de WhatsApp conectada para enviar.
 *  - `check_failed`: el proveedor no respondió (reintentar).
 */
export const NEW_CHAT_STATUSES = [
  'ready',
  'existing',
  'no_whatsapp',
  'unverifiable',
  'blocked',
  'excluded',
  'no_line',
  'check_failed',
] as const
export type NewChatStatus = (typeof NEW_CHAT_STATUSES)[number]

export const newChatCheckSchema = z.object({
  phone: phoneE164Schema,
  /** Línea (bandeja de WhatsApp) por la que se enviaría; por defecto la predeterminada. */
  numberId: uuidSchema.optional(),
})
export type NewChatCheckInput = z.infer<typeof newChatCheckSchema>

/** Línea de WhatsApp que puede enviar (la vía activa de cada bandeja conectada). */
export const newChatLineSchema = z.object({
  numberId: uuidSchema,
  name: z.string(),
  phoneE164: z.string().nullable(),
  provider: z.enum(WHATSAPP_PROVIDERS),
  isDefault: z.boolean(),
})
export type NewChatLine = z.infer<typeof newChatLineSchema>

export const newChatCheckResultSchema = z.object({
  /** Número normalizado (E.164). */
  phone: z.string(),
  status: z.enum(NEW_CHAT_STATUSES),
  /** El proveedor confirmó que el número tiene WhatsApp. */
  verified: z.boolean(),
  /** Línea elegida y su vía. */
  line: newChatLineSchema.nullable(),
  lines: z.array(newChatLineSchema),
  /** Meta (o Twilio): un chat nuevo solo puede empezar con la plantilla aprobada. */
  requiresTemplate: z.boolean(),
  /** Texto que se enviará como plantilla (vista previa) cuando `requiresTemplate`. */
  templatePreview: z.string().nullable(),
  /** Lead o conversación existentes con ese número (por teléfono o identidad). */
  existing: z.object({ leadId: uuidSchema, conversationId: uuidSchema.nullable() }).nullable(),
  /** Nombre de perfil que entrega el proveedor (si lo da). */
  profileName: z.string().nullable(),
})
export type NewChatCheck = z.infer<typeof newChatCheckResultSchema>

export const newChatSchema = z.object({
  phone: phoneE164Schema,
  numberId: uuidSchema.optional(),
  /** Primer mensaje (QR). Con plantilla obligatoria se ignora (sale el texto de la plantilla). */
  text: z.string().trim().min(1).max(4096).optional(),
  /** Nombre del cliente si el asesor lo sabe (si no, el que dé el proveedor). */
  name: z.string().trim().min(1).max(120).optional(),
  /** Ley 1581: quien registra el contacto declara tener su autorización (como un lead manual). */
  dataAuthorization: z.literal(true, { error: LEAD_DATA_AUTHORIZATION_MESSAGE }),
})
export type NewChatInput = z.infer<typeof newChatSchema>

export const newChatResultSchema = z.object({
  conversationId: uuidSchema,
  leadId: uuidSchema,
  /**
   * `true` = se registró un CONTACTO nuevo (todavía no es lead: lo será cuando la persona
   * responda); `false` = ya existía (lead o contacto; no se duplicó).
   */
  contactCreated: z.boolean(),
  item: inboxItemSchema,
})
export type NewChatResult = z.infer<typeof newChatResultSchema>

/**
 * estado de la foto de perfil guardada de un contacto (`contact_avatars.status`): `none` =
 * consultada y sin foto (o privada), `processing` = descargada y en conversión (servicio `media`),
 * `ready` = miniatura y grande listas, `failed` = no se pudo convertir.
 */
export const CONTACT_AVATAR_STATUSES = ['none', 'processing', 'ready', 'failed'] as const
export type ContactAvatarStatus = (typeof CONTACT_AVATAR_STATUSES)[number]

/** `GET /v1/inbox/:id/avatar`: miniatura (128 px, por defecto) o grande (≤ 640 px, visor). */
export const avatarQuerySchema = z.object({
  size: z.enum(['thumb', 'full']).default('thumb'),
  /** Versión de la foto (la pone la API en la URL; solo sirve para la caché del navegador). */
  v: z.string().max(32).optional(),
})
export type AvatarQuery = z.infer<typeof avatarQuerySchema>

/** Qué sabe la bandeja del contacto según la vía (sin huecos: lo que no hay es null). */
export const PROFILE_SOURCES = ['evolution', 'meta', 'instagram', 'messenger', 'crm'] as const

export const contactProfileSchema = z.object({
  conversationId: uuidSchema,
  leadId: uuidSchema,
  channel: z.enum(CHANNEL_TYPES),
  /** De dónde salió el perfil (`crm` = el proveedor no lo da o no respondió). */
  source: z.enum(PROFILE_SOURCES),
  /** Nombre en el CRM (lead). */
  name: z.string().nullable(),
  /** Nombre de perfil en WhatsApp/Instagram/Messenger. */
  profileName: z.string().nullable(),
  /** Redactado por rol como en leads. */
  phone: z.string().nullable(),
  /** WhatsApp ocultó el número (identidad `@lid`). */
  hiddenNumber: z.boolean(),
  /** `@usuario` (Instagram); redactado por rol. */
  channelHandle: z.string().nullable(),
  /** Info / estado del perfil (Evolution). */
  about: z.string().nullable(),
  isBusiness: z.boolean().nullable(),
  business: z
    .object({
      description: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    })
    .nullable(),
  /**
   * Foto en tamaño grande para el visor: la guardada (`/v1/inbox/:id/avatar?size=full&v=…`)
   * o, mientras se procesa la primera vez, la del proveedor como data URL (≤ 256 KB). Null para
   * los roles que ven los contactos enmascarados (FIELD_POLICY).
   */
  picture: z.string().nullable(),
  /** miniatura guardada (la misma `avatarUrl` de la fila de la bandeja). */
  avatarUrl: z.string().nullable().default(null),
  blocked: z
    .object({
      at: isoDateTimeSchema,
      byName: z.string().nullable(),
      /** El bloqueo también quedó en el proveedor (si no, solo en el CRM). */
      providerSynced: z.boolean(),
    })
    .nullable(),
  /** Qué permite la vía: bloquear en el proveedor o solo en el CRM. */
  blockScope: z.enum(['provider', 'crm']),
  counts: z.object({
    media: z.number().int().min(0),
    documents: z.number().int().min(0),
    links: z.number().int().min(0),
    appointments: z.number().int().min(0),
  }),
})
export type ContactProfile = z.infer<typeof contactProfileSchema>

export const PROFILE_ATTACHMENT_TABS = ['media', 'documents', 'links'] as const
export type ProfileAttachmentTab = (typeof PROFILE_ATTACHMENT_TABS)[number]

export const attachmentsQuerySchema = z.object({
  kind: z.enum(PROFILE_ATTACHMENT_TABS).default('media'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(30),
})
export type AttachmentsQuery = z.infer<typeof attachmentsQuerySchema>

export const attachmentSchema = z.object({
  messageId: uuidSchema,
  role: z.enum(MESSAGE_ROLES),
  at: isoDateTimeSchema,
  /** `image|video|audio|document` (multimedia y documentos); null en enlaces. */
  mediaType: z.string().nullable(),
  mediaUrl: z.string().nullable(),
  /** Texto del mensaje (pie de foto, nombre del documento o el mensaje con enlaces). */
  text: z.string(),
  /** Enlaces encontrados en el texto (solo `links`). */
  urls: z.array(z.string()),
})
export type Attachment = z.infer<typeof attachmentSchema>

export const attachmentsPageSchema = z.object({
  items: z.array(attachmentSchema),
  nextCursor: z.string().nullable(),
})
export type AttachmentsPage = z.infer<typeof attachmentsPageSchema>

export const conversationSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
})
export type ConversationSearchQuery = z.infer<typeof conversationSearchQuerySchema>

/** Tope de resultados de la búsqueda dentro de una conversación (los más recientes). */
export const CONVERSATION_SEARCH_MAX = 100

export const conversationSearchSchema = z.object({
  items: z.array(
    z.object({
      messageId: uuidSchema,
      role: z.enum(MESSAGE_ROLES),
      at: isoDateTimeSchema,
      /** Fragmento alrededor de la coincidencia (≤ 160). */
      snippet: z.string(),
    }),
  ),
  /** Hay más de `CONVERSATION_SEARCH_MAX`. */
  truncated: z.boolean(),
})
export type ConversationSearch = z.infer<typeof conversationSearchSchema>

export const blockInputSchema = z.object({
  reason: z.string().trim().max(300).optional(),
})
export type BlockInput = z.infer<typeof blockInputSchema>

export const blockResultSchema = z.object({
  blocked: z.boolean(),
  /** El proveedor aplicó el cambio (false = solo en el CRM, con `note`). */
  providerSynced: z.boolean(),
  note: z.string().nullable(),
})
export type BlockResult = z.infer<typeof blockResultSchema>

export const blockedQuerySchema = z.object({ numberId: uuidSchema.optional() })
export type BlockedQuery = z.infer<typeof blockedQuerySchema>

export const blockedContactSchema = z.object({
  id: uuidSchema,
  leadId: uuidSchema.nullable(),
  conversationId: uuidSchema.nullable(),
  name: z.string().nullable(),
  channel: z.enum(CHANNEL_TYPES),
  /** Redactado por rol. */
  phone: z.string().nullable(),
  channelHandle: z.string().nullable(),
  numberId: uuidSchema.nullable(),
  providerSynced: z.boolean(),
  reason: z.string().nullable(),
  blockedAt: isoDateTimeSchema,
  blockedByName: z.string().nullable(),
})
export type BlockedContact = z.infer<typeof blockedContactSchema>
