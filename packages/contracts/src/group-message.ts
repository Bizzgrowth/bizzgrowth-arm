import { z } from 'zod'
import type { MessagingFeature } from './messaging-capabilities'

/*
 * Mensajes de GRUPOS de WhatsApp en la Bandeja (COPILOTO-REGLAS E4/X5). Campos aditivos
 * del mensaje (`messageSchema`) y lo que se puede hacer desde la Bandeja en un grupo.
 */

/** Tipo de persona del equipo detrás de un participante del grupo. */
export const GROUP_AUTHOR_TEAM = ['user', 'member'] as const

/**
 * Autor de un mensaje de grupo. `key` = clave opaca y estable del participante (no es su celular:
 * sirve para agrupar y dar color); `name` = usuario del equipo, persona del copiloto o nombre de
 * WhatsApp (null si no hay ninguno: la web muestra el celular); `phone` se enmascara para quien
 * ve los contactos enmascarados (FIELD_POLICY, clave `phone`); `line` = lo envió la línea
 * (avisos, el copiloto o alguien desde el celular de la línea).
 */
export const groupAuthorSchema = z.object({
  key: z.string().max(80),
  name: z.string().max(120).nullable(),
  phone: z.string().nullable(),
  team: z.enum(GROUP_AUTHOR_TEAM).nullable(),
  line: z.boolean(),
})
export type GroupAuthor = z.infer<typeof groupAuthorSchema>

export const COPILOT_MARK_STATUSES = ['handled', 'ignored', 'error', 'sent'] as const

/**
 * El copiloto atendió este mensaje (pedido de una persona autorizada) o es su respuesta. Solo lo
 * ven los administradores (su historial es de `settings:manage`; RLS de `copilot_messages`):
 * para el resto el campo no llega. `chat` = clave del chat en Bandeja › Copiloto (enlace a su
 * traza); `proposal` = la propuesta que resume ese mensaje (qué acción y en qué estado).
 */
export const messageCopilotSchema = z.object({
  direction: z.enum(['in', 'out']),
  status: z.enum(COPILOT_MARK_STATUSES),
  chat: z.string().max(120),
  proposal: z
    .object({
      kind: z.string().max(60),
      status: z.string().max(30),
    })
    .nullable(),
})
export type MessageCopilot = z.infer<typeof messageCopilotSchema>

/** Campos aditivos del mensaje de grupo (se mezclan en `messageSchema`). */
export const groupMessageFields = {
  /** autor (solo en chats de grupo). */
  groupAuthor: groupAuthorSchema.nullable().optional(),
  /** marca del copiloto (solo administradores). */
  copilot: messageCopilotSchema.nullable().optional(),
}

const GROUP_TEXT_ONLY =
  'En los grupos, desde la Bandeja se envía texto y se responde citando; fotos, notas de voz y reacciones, desde el celular de la línea.'

/**
 * Lo que la Bandeja permite en un chat de GRUPO (la línea escribe como ella misma). La API rechaza
 * lo demás con el mismo texto (422).
 */
export const GROUP_FEATURES: Readonly<Record<MessagingFeature, true | string>> = {
  image: GROUP_TEXT_ONLY,
  video: GROUP_TEXT_ONLY,
  audio: GROUP_TEXT_ONLY,
  document: GROUP_TEXT_ONLY,
  voice: GROUP_TEXT_ONLY,
  reply: true,
  react: GROUP_TEXT_ONLY,
  edit: GROUP_TEXT_ONLY,
  deleteForEveryone: GROUP_TEXT_ONLY,
  markRead: GROUP_TEXT_ONLY,
  forward: GROUP_TEXT_ONLY,
}
