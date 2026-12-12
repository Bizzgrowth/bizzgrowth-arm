import {
  ESCALATION_CATEGORIES,
  ESCALATION_PRIORITIES,
  KNOWLEDGE_PRECISIONS,
  LEAD_CLOSING_STATUSES,
  LEAD_INTEREST_SIGNALS,
  LEAD_STATUSES,
  LEAD_URGENCIES,
  PROPERTY_TYPES,
  SPAM_CATEGORIES,
} from '@inmobiliaria/contracts'
import { z } from 'zod'

/** Esquemas de entrada del bot-gateway (contrato docs/api/ai-service.md, parte B). */

const tenantId = z.uuid()
const positive = z.number().positive()

export const searchPropertiesSchema = z.object({
  tenant_id: tenantId,
  filters: z
    .object({
      property_type: z.enum(PROPERTY_TYPES).optional(),
      operation_type: z.enum(['sale', 'rent']).optional(),
      price_min: positive.optional(),
      price_max: positive.optional(),
      bedrooms_min: z.number().int().min(0).optional(),
      city: z.string().trim().min(1).max(120).optional(),
      zone: z.string().trim().min(1).max(120).optional(),
      /** texto libre (número, conjunto, título o zona: «305», «Reserva del Molino»). */
      text: z.string().trim().min(1).max(120).optional(),
    })
    .default({}),
  limit: z.number().int().min(1).max(20).default(5),
  offset: z.number().int().min(0).default(0),
})

export const leadContextQuerySchema = z.object({
  tenant_id: tenantId,
  phone: z.string().min(5).max(30),
  query: z.string().max(2000).optional(),
})

/**
 * B.3. Identidad: `phone` (WhatsApp, upsert como siempre) o `lead_id` (Instagram/Messenger, que
 * pueden no tener teléfono; el lead debe existir). `contact_phone`: el teléfono que el cliente
 * dio para que lo llamen (Instagram/Messenger → `leads.phone`; WhatsApp → nota).
 */
export const updateLeadSchema = z
  .object({
    tenant_id: tenantId,
    phone: z.string().min(10).max(20).optional(),
    lead_id: z.uuid().optional(),
    contact_phone: z.string().trim().min(7).max(25).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    email: z.email().optional(),
    preferences: z
      .object({
        property_type: z.array(z.string()).optional(),
        operation_type: z.enum(['sale', 'rent']).optional(),
        budget_min: positive.optional(),
        budget_max: positive.optional(),
        bedrooms_min: z.number().int().min(0).optional(),
        zones: z.array(z.string()).optional(),
        city: z.string().optional(),
        urgency: z.enum(LEAD_URGENCIES).optional(),
      })
      .optional(),
    /**
     * (SEC-28): `won`/`lost` NUNCA se aplican desde aquí; se aceptan por compatibilidad y
     * se convierten en una sugerencia de cierre que el equipo confirma o descarta.
     */
    status: z.enum(LEAD_STATUSES).optional(),
    /** el asistente cree que el cliente cerró (compró/arrendó) o desistió. */
    close_suggestion: z
      .object({
        status: z.enum(LEAD_CLOSING_STATUSES),
        reason: z.string().trim().min(1).max(500).optional(),
      })
      .optional(),
    notes: z.string().trim().min(1).max(5000).optional(),
    score: z.number().int().min(0).max(100).optional(),
    tags: z.array(z.string().max(60)).max(50).optional(),
    conversation_summary: z.string().max(10000).optional(),
    properties_viewed: z.array(z.unknown()).max(200).optional(),
    /**
     * señales de interés que DECIDE la IA (preguntó por crédito/financiación, pidió visitar):
     * alimentan la alerta de cliente caliente (`team-reports/hot-lead.ts`).
     */
    signals: z.array(z.enum(LEAD_INTEREST_SIGNALS)).max(LEAD_INTEREST_SIGNALS.length).optional(),
    /**
     * el cliente pidió (en cualquier idioma, lo DECIDE la IA) no recibir más mensajes por
     * iniciativa de la inmobiliaria (Ley 2300): queda en «no contactar» (`opt_out`). Sus
     * preguntas se siguen respondiendo.
     */
    no_contact: z.literal(true).optional(),
  })
  .refine((v) => Boolean(v.phone || v.lead_id), {
    message: 'Se necesita phone o lead_id',
    path: ['phone'],
  })

export const logConversationSchema = z.object({
  tenant_id: tenantId,
  lead_id: z.uuid(),
  message: z.object({
    role: z.enum(['user', 'assistant', 'system']),
    content: z.string().min(1).max(20000),
    whatsapp_message_id: z.string().max(200).optional(),
  }),
})

export const logPropertyViewsSchema = z.object({
  tenant_id: tenantId,
  lead_id: z.uuid(),
  property_ids: z.array(z.uuid()).min(1).max(50),
  source: z.string().max(40).default('whatsapp_bot'),
})

export const createAppointmentSchema = z.object({
  tenant_id: tenantId,
  lead_id: z.uuid(),
  property_id: z.uuid().optional(),
  advisor_id: z.uuid().optional(),
  scheduled_at: z.iso.datetime({ offset: true }),
  duration_minutes: z
    .number()
    .int()
    .positive()
    .max(24 * 60)
    .default(60),
  notes: z.string().max(2000).optional(),
  /** nombre que el cliente dio en el chat; se guarda en el lead ANTES del aviso al equipo. */
  client_name: z.string().trim().min(1).max(200).optional(),
})

/** `lead_id` (opcional): cliente que pidió la visita, para la consulta al asesor. */
export const ownerAvailabilitySchema = z.object({
  tenant_id: tenantId,
  property_id: z.uuid(),
  lead_id: z.uuid().optional(),
})

export const createEscalationSchema = z.object({
  tenant_id: tenantId,
  lead_id: z.uuid().optional(),
  conversation_id: z.uuid().optional(),
  property_id: z.uuid().optional(),
  reason: z.string().trim().min(5).max(500),
  problem_category: z.enum(ESCALATION_CATEGORIES).optional(),
  priority: z.enum(ESCALATION_PRIORITIES).default('normal'),
  origin: z.enum(['manual', 'automatic']).default('automatic'),
  reporter_name: z.string().max(200).optional(),
  reason_detail: z.string().max(5000).optional(),
})

export const appointmentsQuerySchema = z.object({
  tenant_id: tenantId,
  lead_id: z.uuid().optional(),
  status: z.string().max(40).optional(),
  date_from: z.iso.datetime({ offset: true }).optional(),
  date_to: z.iso.datetime({ offset: true }).optional(),
})

export const cancelAppointmentSchema = z.object({
  tenant_id: tenantId,
  appointment_id: z.uuid(),
  reason: z.string().max(1000).optional(),
  cancelled_by: z.enum(['client', 'agent', 'owner', 'system']).default('client'),
})

export const notifyAppointmentSchema = z.object({ tenant_id: tenantId, appointment_id: z.uuid() })

/**
 * hora que pide el cliente, `AAAA-MM-DDTHH:MM[:SS]` con zona (`Z`/`±HH:MM`) o sin ella (=
 * hora de la inmobiliaria). Fecha y hora deben existir (nada de «2026-13-40T99:99»).
 */
const LOCAL_AT_RE =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/
export const requestedAt = z
  .string()
  .trim()
  .max(35)
  .regex(LOCAL_AT_RE, 'Hora inválida: usa AAAA-MM-DDTHH:MM')
  .refine((v) => {
    const [, y, m, d] = LOCAL_AT_RE.exec(v) ?? []
    const day = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
    return day.getUTCMonth() === Number(m) - 1 && day.getUTCDate() === Number(d)
  }, 'Fecha inválida')

/** cupos libres (propietario ∩ asesor − citas − bloqueos − festivos). */
export const freeSlotsBotSchema = z.object({
  tenant_id: tenantId,
  property_id: z.uuid(),
  lead_id: z.uuid().optional(),
  date_from: z.iso.date().optional(),
  limit: z.number().int().min(1).max(15).optional(),
  /** verificar ESTA hora con el mismo cálculo de `create-appointment` (`decideSlot`). */
  at: requestedAt.optional(),
})

/** reprogramar (sin `appointment_id` → la próxima cita activa del lead del turno). */
export const rescheduleAppointmentSchema = z.object({
  tenant_id: tenantId,
  appointment_id: z.uuid().optional(),
  scheduled_at: z.iso.datetime({ offset: true }),
  reason: z.string().trim().max(500).optional(),
})

/** respuesta del cliente al recordatorio de 24 h. */
export const confirmAttendanceSchema = z.object({
  tenant_id: tenantId,
  appointment_id: z.uuid().optional(),
  response: z.enum(['yes', 'no']),
  note: z.string().trim().max(500).optional(),
})

export const tenantOnlySchema = z.object({ tenant_id: tenantId })

/** B.11: sin lead ni conversación (salen de `X-Bot-Turn`); claves extra se rechazan. */
export const searchHistorySchema = z
  .object({
    tenant_id: tenantId,
    query: z.string().trim().max(200).optional(),
    role: z.enum(['user', 'assistant']).optional(),
    date_from: z.iso.date().optional(),
    date_to: z.iso.date().optional(),
    page: z.number().int().min(1).max(100).default(1),
    page_size: z.number().int().min(1).max(20).default(10),
  })
  .strict()

/**
 * `search-knowledge` (herramienta `buscar_conocimiento`). El modelo solo pone la consulta;
 * precisión, fragmentos y tope los manda el servicio de IA con el nodo Conocimiento del turno.
 */
export const searchKnowledgeSchema = z
  .object({
    tenant_id: tenantId,
    query: z.string().trim().min(2).max(500),
    precision: z.enum(KNOWLEDGE_PRECISIONS).default('normal'),
    top_k: z.number().int().min(1).max(8).default(3),
    max_context_chars: z.number().int().min(500).max(4000).default(2000),
  })
  .strict()

/** ficha de UNA propiedad por id o por código (uno de los dos). */
export const getPropertySchema = z
  .object({
    tenant_id: tenantId,
    property_id: z.uuid().optional(),
    property_code: z.string().trim().min(1).max(60).optional(),
  })
  .strict()
  .refine((b) => Boolean(b.property_id) !== Boolean(b.property_code), {
    message: 'Envía property_id o property_code (solo uno)',
  })

/** motivos con que el asistente decide no contestar (`pausar_conversacion`). */
export const AGENT_PAUSE_MOTIVES = {
  bot_detected: 'parece un bot ajeno o un contestador automático',
  abuse: 'mensajes abusivos u ofensivos',
  jailbreak: 'intentos repetidos de sacarlo de su rol o de obtener información interna',
  gibberish: 'mensajes que no se entienden tras varios intentos de aclarar',
  spam: 'publicidad o spam',
} as const

/** el lead y la conversación salen del turno; el detalle es para el equipo (nunca al cliente). */
export const pauseConversationSchema = z
  .object({
    tenant_id: tenantId,
    reason: z.enum(['bot_detected', 'abuse', 'jailbreak', 'gibberish', 'spam']),
    detail: z.string().trim().min(3).max(500),
  })
  .strict()

/**
 * `marcar_spam`. El lead y la conversación salen del turno (nunca del cuerpo); el detalle
 * es para el equipo (nota interna), nunca para el cliente.
 */
export const markSpamSchema = z
  .object({
    tenant_id: tenantId,
    category: z.enum(SPAM_CATEGORIES),
    detail: z.string().trim().min(3).max(500),
  })
  .strict()
