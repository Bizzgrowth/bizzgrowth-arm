import { z } from 'zod'
import { ASSISTANT_STEPS } from './assistant-trace'
import { isoDateTimeSchema, uuidSchema } from './common'
import {
  APPOINTMENT_STATUSES,
  CHANNEL_TYPES,
  CONVERSATION_STATUSES,
  DOCUMENT_STATUSES,
  ESCALATION_PRIORITIES,
  ESCALATION_STATUSES,
  LEAD_STATUSES,
  MESSAGE_ROLES,
  WHATSAPP_CHANNEL_STATUSES,
} from './enums'
import { PROPERTY_MEDIA_STATUSES } from './media-types'

/*
 * Tiempo real por SSE: `GET /v1/events` (sesión requerida; `text/event-stream`).
 * La API escucha PostgreSQL `LISTEN` en un canal por tenant (`tenant_<uuid sin guiones>`) y
 * reenvía SOLO los eventos del tenant de la sesión. Cada evento SSE:
 *   event: <type>
 *   id: <uuid del evento>
 *   data: <RealtimeEvent JSON>
 * Latido cada 25 s (`: ping` como comentario SSE) para mantener viva la conexión tras proxies.
 * Los payloads son mínimos (ids y campos clave): la web invalida/recarga con TanStack Query.
 * NOTIFY limita el payload a 8000 bytes: nunca enviar textos largos.
 * Para emitir desde la API: `publishEvent(tx, tenantId, { type, data })` (src/realtime).
 */

/** quién escribe en `conversation.typing`. */
export const TYPING_ACTORS = ['customer', 'assistant'] as const
export type TypingActor = (typeof TYPING_ACTORS)[number]

/** `thinking` solo lo usa el Empleado IA; `recording` solo el cliente. */
export const TYPING_STATES = ['thinking', 'composing', 'recording', 'paused'] as const
export type TypingStateValue = (typeof TYPING_STATES)[number]

const base = <T extends string, D extends z.ZodType>(type: T, data: D) =>
  z.object({
    id: uuidSchema,
    type: z.literal(type),
    tenantId: uuidSchema,
    at: isoDateTimeSchema,
    data,
  })

export const realtimeEventSchema = z.discriminatedUnion('type', [
  base(
    'escalation.created',
    z.object({
      id: uuidSchema,
      ticketNumber: z.string().nullable(),
      priority: z.enum(ESCALATION_PRIORITIES),
      reason: z.string(),
      leadId: uuidSchema.nullable(),
    }),
  ),
  base(
    'escalation.updated',
    z.object({
      id: uuidSchema,
      status: z.enum(ESCALATION_STATUSES),
      assignedTo: uuidSchema.nullable(),
    }),
  ),
  base(
    'lead.created',
    // `phone` null en leads de Instagram/Messenger sin teléfono; `channel` (aditivo) = canal.
    z.object({
      id: uuidSchema,
      phone: z.string().nullable(),
      name: z.string().nullable(),
      channel: z.enum(CHANNEL_TYPES).optional(),
    }),
  ),
  base('lead.updated', z.object({ id: uuidSchema, status: z.enum(LEAD_STATUSES) })),
  base(
    'conversation.updated',
    z.object({
      id: uuidSchema,
      /** null en un chat de GRUPO. */
      leadId: uuidSchema.nullable(),
      status: z.enum(CONVERSATION_STATUSES),
      botPaused: z.boolean(),
      /** Aditivos: quién la tomó y fecha del último mensaje (bandeja). */
      takenBy: uuidSchema.nullable().optional(),
      lastMessageAt: isoDateTimeSchema.nullable().optional(),
    }),
  ),
  base(
    'message.created',
    z.object({
      id: uuidSchema,
      conversationId: uuidSchema,
      /** null en un chat de GRUPO (un grupo no es un cliente). */
      leadId: uuidSchema.nullable(),
      role: z.enum(MESSAGE_ROLES),
      /** Primeros 200 caracteres. */
      preview: z.string().max(200),
      /** mensaje de un chat de GRUPO (la web no lo suena ni lo busca en la lista de clientes). */
      group: z.boolean().optional(),
    }),
  ),
  base(
    'message.updated',
    // multimedia lista, estado de entrega/lectura, edición, eliminación, reacción u ocultado.
    z.object({
      id: uuidSchema,
      conversationId: uuidSchema,
      // `trace` = quedó la traza del Empleado IA (plegada bajo el mensaje).
      change: z.enum([
        'media',
        'status',
        'edited',
        'deleted',
        'reaction',
        'hidden',
        'restored',
        'trace',
      ]),
    }),
  ),
  // la foto de perfil del contacto cambió (lista, cabecera y perfil la vuelven a pedir).
  base('conversation.avatar', z.object({ leadId: uuidSchema })),
  base(
    'conversation.typing',
    // «escribiendo…» / «grabando audio…» del cliente (Evolution `PRESENCE_UPDATE`; Meta no
    // lo entrega). también el Empleado IA (`actor: 'assistant'`): «pensando…» con el paso
    // de la herramienta que usa y «escribiendo…» al redactar. Es interno del CRM: nunca se
    // guarda ni se envía al cliente. `paused` = terminó. Sin contenido: solo el estado.
    z.object({
      conversationId: uuidSchema,
      actor: z.enum(TYPING_ACTORS),
      state: z.enum(TYPING_STATES),
      step: z.enum(ASSISTANT_STEPS).optional(),
    }),
  ),
  base(
    'appointment.created',
    z.object({
      id: uuidSchema,
      scheduledAt: isoDateTimeSchema,
      status: z.enum(APPOINTMENT_STATUSES),
    }),
  ),
  base(
    'appointment.updated',
    z.object({
      id: uuidSchema,
      scheduledAt: isoDateTimeSchema,
      status: z.enum(APPOINTMENT_STATUSES),
    }),
  ),
  base(
    'property.updated',
    z.object({ id: uuidSchema, action: z.enum(['created', 'updated', 'deleted']) }),
  ),
  base(
    'property.media',
    z.object({
      id: uuidSchema,
      status: z.enum(PROPERTY_MEDIA_STATUSES),
      progress: z.number().int().min(0).max(100),
    }),
  ),
  base('document.updated', z.object({ id: uuidSchema, status: z.enum(DOCUMENT_STATUSES) })),
  base(
    'whatsapp.status',
    z.object({
      channelId: uuidSchema,
      status: z.enum(WHATSAPP_CHANNEL_STATUSES),
      phoneNumber: z.string().nullable(),
    }),
  ),
  // otra persona publicó o restauró una versión del asistente (solo lo recibe el admin:
  // recurso `assistant`). El panel recarga el estado; el bot ya la usa en el siguiente turno.
  base(
    'assistant.published',
    z.object({
      versionId: uuidSchema,
      number: z.number().int().positive(),
      source: z.enum(['publish', 'restore']),
    }),
  ),
  // progreso del chat de prueba del módulo Empleado IA («pensando…» con el paso): solo lo
  // recibe el administrador (recurso `assistant`) y la web lo muestra solo a quien está probando.
  base(
    'assistant.test_activity',
    z.object({
      userId: uuidSchema,
      state: z.enum(['thinking', 'composing', 'paused']),
      step: z.enum(ASSISTANT_STEPS).optional(),
    }),
  ),
  base(
    'whatsapp.number',
    // cambió una bandeja (número identificado, unión de vías, vía activa, archivo).
    z.object({
      numberId: uuidSchema,
      action: z.enum(['identified', 'joined', 'route_switched', 'updated', 'archived', 'deleted']),
      activeRouteId: uuidSchema.nullable(),
      routeChoiceNeeded: z.boolean(),
    }),
  ),
])
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>
export type RealtimeEventType = RealtimeEvent['type']
export type RealtimeEventData<T extends RealtimeEventType> = Extract<
  RealtimeEvent,
  { type: T }
>['data']

export const REALTIME_EVENT_TYPES = realtimeEventSchema.options.map(
  (o) => o.shape.type.value,
) as RealtimeEventType[]

/** Intervalo del latido SSE (ms). */
export const SSE_HEARTBEAT_MS = 25_000

/** Canal LISTEN/NOTIFY de un tenant (identificador válido de PostgreSQL, ≤ 63 bytes). */
export function tenantChannel(tenantId: string): string {
  return `tenant_${tenantId.replaceAll('-', '').toLowerCase()}`
}
