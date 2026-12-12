import { z } from 'zod'
import { isoDateTimeSchema, phoneE164Schema, uuidSchema } from './common'
import { WHATSAPP_CHANNEL_STATUSES, WHATSAPP_PROVIDERS } from './enums'

/*
 * Canales de WhatsApp por tenant (Evolution, Meta Cloud API, Twilio). Admin, `whatsapp:manage`
 * para escribir; cualquier rol puede leer el estado.
 *   GET    /v1/whatsapp/channels                 → { items: WhatsappChannel[] }
 *   POST   /v1/whatsapp/channels                 ChannelCreateInput → 201 WhatsappChannel
 *   PATCH  /v1/whatsapp/channels/:id             ChannelUpdateInput → WhatsappChannel
 *   DELETE /v1/whatsapp/channels/:id             → Deleted (desconecta primero)
 *   POST   /v1/whatsapp/channels/:id/connect     ConnectInput (según proveedor) → ConnectResult
 *   GET    /v1/whatsapp/channels/:id/status      → ChannelStatus (Evolution: refresca el QR mientras conecta)
 *   POST   /v1/whatsapp/channels/:id/disconnect  → ChannelStatus
 *   POST   /v1/whatsapp/channels/:id/test        TestMessageInput → { sent: true, messageId }
 * Webhooks entrantes: `POST /webhooks/whatsapp/:provider/:channelId` (firma por proveedor).
 * Las credenciales se guardan cifradas (AES-256-GCM) y NUNCA vuelven en las respuestas.
 * La web sondea el estado cada 5 s mientras `connecting` y recibe `whatsapp.status` por SSE.
 */

export const whatsappProviderSchema = z.enum(WHATSAPP_PROVIDERS)
export const whatsappChannelStatusSchema = z.enum(WHATSAPP_CHANNEL_STATUSES)

export const WHATSAPP_PROVIDER_LABELS: Record<(typeof WHATSAPP_PROVIDERS)[number], string> = {
  evolution: 'WhatsApp (código QR · Evolution API)',
  meta: 'WhatsApp Business Cloud API (Meta)',
  twilio: 'Twilio WhatsApp',
}

export const whatsappChannelSchema = z.object({
  id: uuidSchema,
  provider: whatsappProviderSchema,
  name: z.string(),
  isDefault: z.boolean(),
  status: whatsappChannelStatusSchema,
  phoneNumber: z.string().nullable(),
  connectedAt: isoDateTimeSchema.nullable(),
  /** Instancia (Evolution), phone_number_id (Meta) o sender (Twilio). */
  externalId: z.string().nullable(),
  lastError: z.string().nullable(),
  /** Hay credenciales guardadas (sin revelarlas). */
  hasCredentials: z.boolean(),
  /** URL que se configura en el proveedor (Meta/Twilio); Evolution la configura la API. */
  webhookUrl: z.string(),
  /** El proveedor está configurado en el servidor (p. ej. EVOLUTION_API_URL). */
  providerConfigured: z.boolean(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type WhatsappChannel = z.infer<typeof whatsappChannelSchema>

export const channelCreateSchema = z.object({
  provider: whatsappProviderSchema,
  name: z.string().trim().min(1).max(80).default('WhatsApp principal'),
  isDefault: z.boolean().default(false),
})
export type ChannelCreateInput = z.infer<typeof channelCreateSchema>

export const channelUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    isDefault: z.literal(true),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nada que actualizar')
export type ChannelUpdateInput = z.infer<typeof channelUpdateSchema>

/** Evolution: usa el servidor global (EVOLUTION_API_URL/KEY); devuelve QR. */
export const evolutionConnectSchema = z.object({
  provider: z.literal('evolution'),
  /** Número para vincular con código en lugar de QR (opcional). */
  pairingPhone: phoneE164Schema.optional(),
})

/** Meta Cloud API: credenciales del número del tenant. */
export const metaConnectSchema = z.object({
  provider: z.literal('meta'),
  phoneNumberId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, 'phone_number_id inválido'),
  wabaId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, 'ID de la cuenta de WhatsApp Business inválido'),
  accessToken: z.string().trim().min(20, 'Token de acceso inválido'),
  /** Secreto de la app para verificar `X-Hub-Signature-256` (si no, META_APP_SECRET del servidor). */
  appSecret: z.string().trim().min(8).optional(),
  /** Token de verificación del webhook; si falta lo genera la API y lo devuelve una vez. */
  verifyToken: z.string().trim().min(8).max(200).optional(),
})

/** Twilio: credenciales de la cuenta (o las del servidor) y número remitente. */
export const twilioConnectSchema = z.object({
  provider: z.literal('twilio'),
  accountSid: z
    .string()
    .trim()
    .regex(/^AC[0-9a-fA-F]{32}$/, 'Account SID inválido'),
  authToken: z.string().trim().min(16, 'Auth token inválido'),
  fromNumber: phoneE164Schema,
  messagingServiceSid: z
    .string()
    .trim()
    .regex(/^MG[0-9a-fA-F]{32}$/, 'Messaging Service SID inválido')
    .optional(),
})

export const connectSchema = z.discriminatedUnion('provider', [
  evolutionConnectSchema,
  metaConnectSchema,
  twilioConnectSchema,
])
export type ConnectInput = z.infer<typeof connectSchema>

export const channelStatusSchema = z.object({
  id: uuidSchema,
  status: whatsappChannelStatusSchema,
  /** QR como data URL (`data:image/png;base64,…`) mientras Evolution vincula. */
  qrCode: z.string().nullable(),
  pairingCode: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  connectedAt: isoDateTimeSchema.nullable(),
  lastError: z.string().nullable(),
})
export type ChannelStatus = z.infer<typeof channelStatusSchema>

export const connectResultSchema = channelStatusSchema.extend({
  /** Solo Meta y solo si la API lo generó: se muestra una vez. */
  verifyToken: z.string().nullable(),
  webhookUrl: z.string(),
})
export type ConnectResult = z.infer<typeof connectResultSchema>

export const testMessageSchema = z.object({
  to: phoneE164Schema,
  text: z.string().trim().min(1).max(1000).default('Mensaje de prueba de Bizzgrowth ARM'),
})
export type TestMessageInput = z.infer<typeof testMessageSchema>

// ---------------------------------------------------------------------------
// Plantillas de notificación: catálogo único + Content SIDs de Twilio
//   GET /v1/whatsapp/channels/:id/templates  → ChannelTemplates
//   PUT /v1/whatsapp/channels/:id/templates  ChannelTemplatesInput → ChannelTemplates (whatsapp:manage)
// Meta usa plantillas aprobadas por NOMBRE (idioma META_TEMPLATE_LANGUAGE); Twilio necesita el
// Content SID (`HX…`) de cada plantilla aprobada en su Content API; sin SID se envía el texto
// equivalente (solo válido dentro de la ventana de 24 h). Evolution siempre envía texto.
// ---------------------------------------------------------------------------

export const WHATSAPP_TEMPLATE_NAMES = [
  'cita_agendada',
  'cita_visita_propietario',
  'cita_cancelada',
  'escalacion_humano',
  'escalacion_propiedad',
  'consulta_disponibilidad',
  'recordatorio_24h',
  'recordatorio_1h',
  'recordatorio_24h_confirmar',
  'cita_cambio',
] as const
export type WhatsappTemplateName = (typeof WHATSAPP_TEMPLATE_NAMES)[number]

/** Para qué sirve cada plantilla y sus variables {{1}}, {{2}}… (en orden). */
export const WHATSAPP_TEMPLATE_CATALOG: Record<
  WhatsappTemplateName,
  { label: string; recipient: string; params: string[]; buttons: string[] }
> = {
  cita_agendada: {
    label: 'Cita agendada',
    recipient: 'Asesor',
    params: ['cliente', 'teléfono', 'propiedad', 'fecha', 'notas'],
    buttons: [],
  },
  cita_visita_propietario: {
    label: 'Visita para aprobar',
    recipient: 'Propietario',
    params: ['propiedad', 'dirección', 'fecha', 'cliente', 'teléfono', 'notas'],
    buttons: ['Confirmar visita', 'Reprogramar', 'Ya no disponible'],
  },
  cita_cancelada: {
    label: 'Cita cancelada',
    recipient: 'Asesor y propietario',
    params: ['propiedad', 'fecha', 'cliente', 'teléfono', 'motivo'],
    buttons: [],
  },
  escalacion_humano: {
    label: 'Escalación a un asesor',
    recipient: 'Asesor',
    params: ['cliente', 'teléfono', 'motivo', 'prioridad'],
    buttons: [],
  },
  escalacion_propiedad: {
    label: 'Problema en una propiedad',
    recipient: 'Asesor',
    params: ['inquilino', 'teléfono', 'propiedad', 'problema', 'prioridad'],
    buttons: [],
  },
  consulta_disponibilidad: {
    label: 'Consulta de disponibilidad',
    recipient: 'Asesor',
    params: ['cliente', 'propiedad', 'fecha'],
    buttons: [],
  },
  recordatorio_24h: {
    label: 'Primer recordatorio',
    recipient: 'Asesor y cliente',
    params: ['cliente', 'propiedad', 'fecha', 'dirección'],
    buttons: [],
  },
  recordatorio_1h: {
    label: 'Recordatorio final',
    recipient: 'Asesor y cliente',
    params: ['cliente', 'propiedad', 'fecha', 'dirección'],
    buttons: [],
  },
  // recordatorio al CLIENTE con la pregunta "¿Confirmas?" (botones SÍ/NO); el primero
  // o, si el primero no sale, el final.
  recordatorio_24h_confirmar: {
    label: 'Recordatorio con confirmación',
    recipient: 'Cliente',
    params: ['cliente', 'propiedad', 'fecha', 'dirección'],
    buttons: ['Sí, asistiré', 'No podré ir'],
  },
  // aviso al CLIENTE de un cambio que hizo el equipo o el propietario (agendada desde el
  // panel, confirmada, reprogramada o cancelada). Fuera de las 24 h de Meta solo sale así.
  cita_cambio: {
    label: 'Cambio en la cita',
    recipient: 'Cliente',
    params: ['cliente', 'propiedad', 'cambio', 'fecha'],
    buttons: [],
  },
}

export const TWILIO_CONTENT_SID_RE = /^HX[0-9a-fA-F]{32}$/

export const channelTemplatesSchema = z.object({
  provider: whatsappProviderSchema,
  /** El proveedor admite Content SIDs (solo Twilio). */
  supportsContentSids: z.boolean(),
  templates: z.array(
    z.object({
      name: z.enum(WHATSAPP_TEMPLATE_NAMES),
      contentSid: z.string().nullable(),
    }),
  ),
})
export type ChannelTemplates = z.infer<typeof channelTemplatesSchema>

export const channelTemplatesInputSchema = z.object({
  /** SID por plantilla; `null` o '' lo quita (se usa el texto equivalente). */
  contentSids: z.partialRecord(
    z.enum(WHATSAPP_TEMPLATE_NAMES),
    z.union([
      z.string().trim().regex(TWILIO_CONTENT_SID_RE, 'Content SID inválido (HX + 32 hex)'),
      z.literal(''),
      z.null(),
    ]),
  ),
})
export type ChannelTemplatesInput = z.infer<typeof channelTemplatesInputSchema>
