import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { MESSAGE_ROLES } from './enums'
import { GROUP_AUTHOR_TEAM } from './group-message'
import { MESSAGE_KINDS } from './message-media'

/*
 * GRUPOS de WhatsApp en la Bandeja (CANALES-Y-BANDEJA.md §22; COPILOTO-REGLAS E4/X5).
 * Rutas (`modules/inbox-groups/**`, permisos en `route-policies-inbox.ts`):
 *   GET  /v1/inbox/groups              InboxGroupsQuery → InboxGroupList (`enabled` = interruptor)
 *   GET  /v1/inbox/groups/:id          → InboxGroupDetail (panel: participantes conocidos)
 *   POST /v1/inbox/groups/:id/read     → { conversationId, lastReadAt } (estado personal)
 * `:id` = la conversación del grupo. El hilo es `GET /v1/conversations/:id/messages` (cada mensaje
 * con su `groupAuthor`) y responder es `POST /v1/conversations/:id/messages` (sale como la línea,
 * queda con el usuario que lo envió). Un grupo NO es un cliente: sin lead, sin Empleado IA.
 * Interruptor por inmobiliaria: `settings.inbox.show_groups` (Configuración › Bandeja).
 */

export const inboxGroupsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  /** Solo los grupos con mensajes sin leer (por mí). */
  unread: z.enum(['true', 'false']).optional(),
})
export type InboxGroupsQuery = z.infer<typeof inboxGroupsQuerySchema>

export const inboxGroupItemSchema = z.object({
  conversationId: uuidSchema,
  group: z.object({
    id: uuidSchema,
    /** Asunto del grupo en WhatsApp (null si aún no se pudo leer: «Grupo de WhatsApp»). */
    name: z.string().nullable(),
  }),
  lastMessage: z
    .object({
      preview: z.string(),
      role: z.enum(MESSAGE_ROLES),
      kind: z.enum(MESSAGE_KINDS).nullable(),
      /** Quién lo escribió (nombre o null: entonces la web dice «Alguien»). */
      authorName: z.string().nullable(),
      /** Lo envió la línea (desde la plataforma, el copiloto, un aviso o el celular). */
      fromLine: z.boolean(),
      at: isoDateTimeSchema,
    })
    .nullable(),
  /** Mensajes del grupo sin leer por mí (tope 99). */
  unreadCount: z.number().int().min(0).max(99),
  /** El grupo es del copiloto del equipo (Avisos con el tema «copiloto»; solo administradores). */
  copilot: z.boolean(),
  /** Número (bandeja) de la línea que está en el grupo. */
  numberId: uuidSchema.nullable(),
})
export type InboxGroupItem = z.infer<typeof inboxGroupItemSchema>

export const inboxGroupListSchema = z.object({
  /** Interruptor «Mostrar grupos en la Bandeja» (apagado: lista vacía y sin filtro). */
  enabled: z.boolean(),
  items: z.array(inboxGroupItemSchema),
})
export type InboxGroupList = z.infer<typeof inboxGroupListSchema>

/** Participante conocido (alguien que escribió en el grupo desde que se guardan sus mensajes). */
export const groupParticipantSchema = z.object({
  key: z.string().max(80),
  name: z.string().nullable(),
  /** Enmascarado para quien ve los contactos enmascarados (FIELD_POLICY, clave `phone`). */
  phone: z.string().nullable(),
  team: z.enum(GROUP_AUTHOR_TEAM).nullable(),
  messages: z.number().int().min(0),
  lastAt: isoDateTimeSchema,
})
export type GroupParticipant = z.infer<typeof groupParticipantSchema>

export const inboxGroupDetailSchema = z.object({
  item: inboxGroupItemSchema,
  /** Desde cuándo se guardan los mensajes del grupo en la Bandeja. */
  since: isoDateTimeSchema,
  /** Clave del chat en Bandeja › Copiloto (solo administradores y si es grupo del copiloto). */
  copilotChat: z.string().nullable(),
  participants: z.array(groupParticipantSchema),
})
export type InboxGroupDetail = z.infer<typeof inboxGroupDetailSchema>

export const groupReadResultSchema = z.object({
  conversationId: uuidSchema,
  lastReadAt: isoDateTimeSchema,
})
export type GroupReadResult = z.infer<typeof groupReadResultSchema>
