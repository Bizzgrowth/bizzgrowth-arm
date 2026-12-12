import { z } from 'zod'
import { assistantTraceSchema } from './assistant-trace'
import { isoDateTimeSchema, uuidSchema } from './common'
import { COPILOT_ACTION_KINDS } from './copilot'
import {
  copilotChatViewFields,
  copilotMessageViewFields,
  copilotPersonSchema,
  copilotProposalViewFields,
} from './copilot-history-view'
import { copilotCallViewSchema } from './copilot-voice'

/*
 * HISTORIAL DEL COPILOTO EN LA BANDEJA (solo lectura, solo administradores: son los únicos
 * que leen `copilot_messages` y `copilot_actions` por RLS). El copiloto NO crea leads ni chats de
 * clientes: su conversación con el equipo se ve en la Bandeja › «Copiloto», aparte.
 *
 *   GET /v1/tenant/copilot/history                     → { items: CopilotHistoryChat[] }
 *   GET /v1/tenant/copilot/history/thread?chat=&before= → CopilotHistoryPage
 *   GET /v1/tenant/copilot/history/lead/:id             → CopilotTeamMatch (¿el cliente es del equipo?)
 * Permiso `settings:manage` (route-policies-copilot.ts): asesor 403, solo lectura 404, otra
 * inmobiliaria el mismo 404 que lo inexistente.
 */

/** Clave del chat del copiloto: el id del grupo (`…@g.us`) o `directo:<persona>`. */
export const copilotChatKeySchema = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .regex(/^[\w@.:+-]+$/, 'Chat inválido')

export const COPILOT_PROPOSAL_STATES = [
  'pending',
  'applied',
  'cancelled',
  'expired',
  'failed',
  'superseded',
] as const
export type CopilotProposalState = (typeof COPILOT_PROPOSAL_STATES)[number]
export const COPILOT_PROPOSAL_STATE_LABELS: Record<CopilotProposalState, string> = {
  pending: 'Pendiente',
  applied: 'Aplicada',
  cancelled: 'Cancelada',
  expired: 'Vencida',
  failed: 'Falló',
  superseded: 'Reemplazada',
}

/** Nombre corto de cada acción con confirmación (lo que se ve en la propuesta). */
export const COPILOT_ACTION_KIND_LABELS: Record<(typeof COPILOT_ACTION_KINDS)[number], string> = {
  create_property: 'Crear apartamento',
  edit_property: 'Editar apartamento',
  add_photos: 'Agregar fotos',
  remove_photos: 'Quitar fotos',
  set_cover: 'Cambiar portada',
  set_owner: 'Cambiar propietario',
  send_message: 'Enviar mensaje al cliente',
  resume_and_reply: 'Reactivar la IA y responder',
  pause_bot: 'Pausar el Empleado IA',
  take_chat: 'Tomar el chat',
  release_chat: 'Soltar el chat',
  assign_escalation: 'Asignar escalación',
  resolve_escalation: 'Resolver escalación',
  create_appointment: 'Agendar cita',
  reschedule_appointment: 'Reprogramar cita',
  cancel_appointment: 'Cancelar cita',
  confirm_appointment: 'Confirmar cita',
  set_lead_status: 'Cambiar estado del lead',
  assign_lead: 'Asignar lead',
  add_lead_note: 'Agregar nota al lead',
  edit_owner: 'Editar propietario',
  complete_appointment: 'Marcar cita realizada',
  no_show_appointment: 'Marcar «no asistió»',
  resume_bot: 'Encender el Empleado IA',
  create_lead: 'Registrar cliente',
  set_assistant_photos: 'Fotos para WhatsApp',
  update_settings: 'Cambiar configuración',
  update_assistant: 'Cambiar el Empleado IA',
  save_image: 'Guardar imagen con IA',
  send_photos: 'Enviar todas las fotos',
  restore_photo: 'Recuperar foto original',
  send_image_to_team: 'Enviar imagen al equipo',
}

/** Un chat del copiloto (fila de la lista). */
export const copilotHistoryChatSchema = z.object({
  chat: copilotChatKeySchema,
  kind: z.enum(['direct', 'group']),
  /** Persona (chat directo) o nombre del grupo. */
  title: z.string(),
  /** Personas autorizadas que le han escrito (máx. 5). */
  people: z.array(z.string()).max(5),
  lastAt: isoDateTimeSchema,
  /** Último texto (≤ 140; null si lo último fue un intento ignorado o una foto sin pie). */
  lastText: z.string().max(141).nullable(),
  lastFrom: z.enum(['team', 'copilot', 'ignored']),
  requests: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  ...copilotChatViewFields,
})
export type CopilotHistoryChat = z.infer<typeof copilotHistoryChatSchema>

const messageEntry = z.object({
  type: z.literal('message'),
  id: uuidSchema,
  at: isoDateTimeSchema,
  /** `in` = pedido de una persona; `out` = respuesta del copiloto. */
  direction: z.enum(['in', 'out']),
  /** Quién lo pidió (persona autorizada o nombre que mostró WhatsApp en un intento ignorado). */
  who: z.string().nullable(),
  /** Nunca el de un no autorizado (no se guarda). */
  text: z.string().nullable(),
  /** Intento de alguien no autorizado: solo se ve que ocurrió. */
  ignored: z.boolean(),
  /** Trae foto, documento o nota de voz (ver `kind` y `media`). */
  hasMedia: z.boolean(),
  /** pedido o respuesta dentro de una LLAMADA de WhatsApp (se dijo en voz). */
  viaCall: z.boolean().optional(),
  ...copilotMessageViewFields,
})

const proposalEntry = z.object({
  type: z.literal('proposal'),
  id: uuidSchema,
  at: isoDateTimeSchema,
  kind: z.enum(COPILOT_ACTION_KINDS),
  who: z.string().nullable(),
  /** Resumen que el copiloto le mostró a la persona (antes → después). */
  summary: z.string().nullable(),
  state: z.enum(COPILOT_PROPOSAL_STATES),
  /** Resultado o motivo (texto propio). */
  result: z.string().nullable(),
  resolvedAt: isoDateTimeSchema.nullable(),
  expiresAt: isoDateTimeSchema,
  ...copilotProposalViewFields,
})

/**
 * pedido de una persona reconocida que el filtro descartó ANTES del turno (límite por minuto,
 * sin permisos): no queda el mensaje, solo su traza.
 */
const traceEntry = z.object({
  type: z.literal('trace'),
  id: uuidSchema,
  at: isoDateTimeSchema,
  author: copilotPersonSchema.nullable(),
  trace: assistantTraceSchema,
})

/** una llamada de WhatsApp al copiloto (duración, transcripción, PIN, resumen enviado). */
const callEntry = z.object({
  type: z.literal('call'),
  id: uuidSchema,
  at: isoDateTimeSchema,
  author: copilotPersonSchema.nullable(),
  call: copilotCallViewSchema,
})

export const copilotHistoryEntrySchema = z.discriminatedUnion('type', [
  messageEntry,
  proposalEntry,
  traceEntry,
  callEntry,
])
export type CopilotHistoryEntry = z.infer<typeof copilotHistoryEntrySchema>

export const copilotHistoryQuerySchema = z.object({
  chat: copilotChatKeySchema,
  before: isoDateTimeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
})
export type CopilotHistoryQuery = z.infer<typeof copilotHistoryQuerySchema>

export const copilotHistoryPageSchema = z.object({
  chat: copilotHistoryChatSchema,
  /** De lo más viejo a lo más nuevo. */
  items: z.array(copilotHistoryEntrySchema),
  /** Cursor para lo anterior (fecha de lo más viejo entregado) o null. */
  nextBefore: isoDateTimeSchema.nullable(),
})
export type CopilotHistoryPage = z.infer<typeof copilotHistoryPageSchema>

export const copilotHistoryListSchema = z.object({
  items: z.array(copilotHistoryChatSchema),
})
export type CopilotHistoryList = z.infer<typeof copilotHistoryListSchema>

/** ¿El cliente de un chat es una persona del copiloto conectada? (aviso discreto en su chat). */
export const copilotTeamMatchSchema = z.object({
  match: z
    .object({
      memberName: z.string(),
      /** Su chat directo con el copiloto (null si aún no le ha escrito). */
      chat: copilotChatKeySchema.nullable(),
    })
    .nullable(),
})
export type CopilotTeamMatch = z.infer<typeof copilotTeamMatchSchema>
