import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'

/*
 * Herramientas de la bandeja (CANALES-Y-BANDEJA.md §14): estado PERSONAL de cada chat
 * (fijar, archivar, marcar como no leído), etiquetas con color, respuestas rápidas, límites del
 * anti-spam editables y borrado lógico del chat. Rutas (`modules/inbox/**`):
 *   POST   /v1/conversations/:id/pin        { pinned }    → InboxItem   (conversations:read)
 *   POST   /v1/conversations/:id/archive    { archived }  → InboxItem   (conversations:read)
 *   POST   /v1/conversations/:id/unread                   → InboxItem   (conversations:read)
 *   PUT    /v1/conversations/:id/labels     { labelIds }  → InboxItem   (conversations:write)
 *   DELETE /v1/conversations/:id                          → Deleted     (conversations:write)
 *   POST   /v1/conversations/:id/restore                  → InboxItem   (leads:delete = admin)
 *   GET    /v1/inbox/deleted                              → { items }   (leads:delete = admin)
 *   GET    /v1/inbox/labels · POST · PATCH /:id · DELETE /:id  (leer conversations:read;
 *          crear/editar/borrar settings:manage)
 *   GET    /v1/inbox/quick-replies · POST · PATCH /:id · DELETE /:id (leer conversations:write;
 *          crear/editar/borrar settings:manage)
 *   GET    /v1/inbox/settings (settings:read) · PATCH (settings:manage)
 */

/** Máximo de chats fijados por persona (como WhatsApp). */
export const INBOX_MAX_PINNED = 3

export const pinInputSchema = z.object({ pinned: z.boolean() })
export type PinInput = z.infer<typeof pinInputSchema>
export const archiveInputSchema = z.object({ archived: z.boolean() })
export type ArchiveInput = z.infer<typeof archiveInputSchema>

/** Colores de etiqueta (tokens de la UI; claro y oscuro). */
export const INBOX_LABEL_COLORS = [
  'blue',
  'green',
  'amber',
  'red',
  'violet',
  'pink',
  'teal',
  'slate',
] as const
export type InboxLabelColor = (typeof INBOX_LABEL_COLORS)[number]
export const INBOX_MAX_LABELS = 30

export const inboxLabelSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  color: z.enum(INBOX_LABEL_COLORS),
  /** Conversaciones abiertas con esta etiqueta. */
  count: z.number().int().min(0),
})
export type InboxLabel = z.infer<typeof inboxLabelSchema>

export const inboxLabelInputSchema = z.object({
  name: z.string().trim().min(1, 'Escribe un nombre').max(40),
  color: z.enum(INBOX_LABEL_COLORS).default('blue'),
})
export type InboxLabelInput = z.infer<typeof inboxLabelInputSchema>
export const inboxLabelPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    color: z.enum(INBOX_LABEL_COLORS),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nada que actualizar' })
export type InboxLabelPatch = z.infer<typeof inboxLabelPatchSchema>

export const conversationLabelsInputSchema = z.object({
  labelIds: z.array(uuidSchema).max(10),
})
export type ConversationLabelsInput = z.infer<typeof conversationLabelsInputSchema>

/**
 * Variables de las respuestas rápidas (se reemplazan al insertar en el compositor):
 * `{cliente}` primer nombre del cliente, `{asesor}` primer nombre de quien escribe,
 * `{inmobiliaria}` nombre de la inmobiliaria.
 */
export const QUICK_REPLY_VARIABLES = ['cliente', 'asesor', 'inmobiliaria'] as const
export const INBOX_MAX_QUICK_REPLIES = 100

export const quickReplySchema = z.object({
  id: uuidSchema,
  /** Atajo sin la barra: `/saludo` → `saludo`. */
  shortcut: z.string(),
  title: z.string(),
  body: z.string(),
  updatedAt: isoDateTimeSchema,
})
export type QuickReply = z.infer<typeof quickReplySchema>

const shortcut = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9ñ_-]{1,24}$/, 'Usa de 1 a 24 letras, números, guion o guion bajo, sin espacios')
export const quickReplyInputSchema = z.object({
  shortcut,
  title: z.string().trim().min(1, 'Escribe un título').max(60),
  body: z.string().trim().min(1, 'Escribe el texto').max(1000),
})
export type QuickReplyInput = z.infer<typeof quickReplyInputSchema>
export const quickReplyPatchSchema = z
  .object({
    shortcut,
    title: z.string().trim().min(1).max(60),
    body: z.string().trim().min(1).max(1000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nada que actualizar' })
export type QuickReplyPatch = z.infer<typeof quickReplyPatchSchema>

/**
 * Límites del anti-spam de la bandeja (editables por el admin; valores por defecto):
 *  - `proactiveMaxPer24h`: mensajes sin que el cliente haya escrito (reaperturas y avisos) por
 *    contacto cada 24 h;
 *  - `newChatsPerDay`: chats NUEVOS que puede abrir una línea por QR en 24 h;
 *  - `unansweredMax`: mensajes que un asesor puede enviar en un chat nuevo antes de que el
 *    cliente responda (por QR; por Meta solo la plantilla).
 */
export const INBOX_SETTINGS_DEFAULTS = {
  proactiveMaxPer24h: 2,
  newChatsPerDay: 20,
  unansweredMax: 2,
} as const

export const inboxSettingsSchema = z.object({
  proactiveMaxPer24h: z.number().int().min(1).max(10),
  newChatsPerDay: z.number().int().min(1).max(200),
  unansweredMax: z.number().int().min(1).max(5),
  updatedAt: isoDateTimeSchema.nullable(),
})
export type InboxSettings = z.infer<typeof inboxSettingsSchema>

export const inboxSettingsPatchSchema = inboxSettingsSchema
  .omit({ updatedAt: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nada que actualizar' })
export type InboxSettingsPatch = z.infer<typeof inboxSettingsPatchSchema>

/** Chat eliminado (borrado lógico: recuperable por un admin; NO es la supresión de la Ley 1581). */
export const deletedConversationSchema = z.object({
  conversationId: uuidSchema,
  leadId: uuidSchema,
  name: z.string().nullable(),
  phone: z.string().nullable(),
  deletedAt: isoDateTimeSchema,
  deletedByName: z.string().nullable(),
  lastMessageAt: isoDateTimeSchema.nullable(),
})
export type DeletedConversation = z.infer<typeof deletedConversationSchema>
