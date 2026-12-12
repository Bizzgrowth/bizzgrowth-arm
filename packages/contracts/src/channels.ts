import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import {
  CHANNEL_TYPES,
  type ChannelType,
  MESSAGING_PROVIDERS,
  type MessagingProvider,
} from './enums'
import { connectSchema as whatsappConnectSchema } from './whatsapp'

/*
 * Canales de mensajería del tenant: WhatsApp (Evolution, Meta Cloud API, Twilio), Instagram
 * Direct y Facebook Messenger (plataforma de mensajería de Meta). Misma tabla y mismo pipeline
 * (dedup, excluidos, buffer, lock, asistente con memoria por lead, escalaciones, citas,
 * notificaciones, filtro de salida). Lectura `whatsapp:read`, escritura `whatsapp:manage`.
 *   GET    /v1/channels                    → { items: MessagingChannel[] } (todos los tipos)
 *   POST   /v1/channels                    MessagingChannelCreateInput → 201 MessagingChannel
 *   PATCH  /v1/channels/:id                { name?, isDefault? } → MessagingChannel
 *   DELETE /v1/channels/:id                → Deleted (desuscribe/desconecta primero)
 *   POST   /v1/channels/:id/connect        MessagingConnectInput → ConnectResult
 *   GET    /v1/channels/:id/status         → ChannelStatus
 *   POST   /v1/channels/:id/verify         → ChannelVerifyResult ("Probar": credenciales contra el proveedor)
 *   POST   /v1/channels/:id/disconnect     → ChannelStatus
 * `/v1/whatsapp/channels/*` sigue igual y solo ve canales de WhatsApp.
 * Webhooks: `/webhooks/{instagram|messenger}/:channelId` (app propia del tenant) o
 * `/webhooks/{instagram|messenger}` (app de la plataforma; se enruta por el id de la cuenta).
 */

export const channelTypeSchema = z.enum(CHANNEL_TYPES)
export const messagingProviderSchema = z.enum(MESSAGING_PROVIDERS)

export const CHANNEL_TYPE_LABELS: Record<ChannelType, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

/** Tipo de canal de cada proveedor. */
export const CHANNEL_TYPE_OF_PROVIDER: Record<MessagingProvider, ChannelType> = {
  evolution: 'whatsapp',
  meta: 'whatsapp',
  twilio: 'whatsapp',
  instagram: 'instagram',
  messenger: 'messenger',
}

export const channelTypeOf = (provider: MessagingProvider): ChannelType =>
  CHANNEL_TYPE_OF_PROVIDER[provider]

/** Ventana estándar de Meta (Instagram/Messenger): 24 h desde el último mensaje del cliente. */
export const META_STANDARD_WINDOW_HOURS = 24
/** Etiqueta `HUMAN_AGENT`: respuestas HUMANAS hasta 7 días después del último mensaje. */
export const META_HUMAN_AGENT_WINDOW_HOURS = 24 * 7

export const messagingChannelSchema = z.object({
  id: uuidSchema,
  channelType: channelTypeSchema,
  provider: messagingProviderSchema,
  name: z.string(),
  isDefault: z.boolean(),
  status: z.enum(['disconnected', 'connecting', 'connected', 'error']),
  /** WhatsApp: número conectado. Instagram/Messenger: null. */
  phoneNumber: z.string().nullable(),
  /** Instagram: `@usuario`; Messenger: nombre de la página. */
  accountHandle: z.string().nullable(),
  connectedAt: isoDateTimeSchema.nullable(),
  /** Instancia (Evolution), phone_number_id (Meta), sender (Twilio), id de la cuenta de Instagram o id de la página. */
  externalId: z.string().nullable(),
  lastError: z.string().nullable(),
  hasCredentials: z.boolean(),
  /** URL del webhook de ESTE canal (app propia del tenant). */
  webhookUrl: z.string(),
  /** Instagram/Messenger: URL compartida de la app de la plataforma (si el servidor la tiene configurada). */
  sharedWebhookUrl: z.string().nullable(),
  providerConfigured: z.boolean(),
  /**
   * Instagram (inicio de sesión de Instagram): estado de la renovación automática del
   * token de 60 días. null en los demás canales. Opcional por compatibilidad.
   */
  token: z
    .object({
      /** Vencimiento que informó Meta en la última renovación (null = aún no renovado). */
      expiresAt: isoDateTimeSchema.nullable(),
      refreshedAt: isoDateTimeSchema.nullable(),
      /** Motivo del último fallo (sin datos secretos); null si la última renovación salió bien. */
      refreshError: z.string().nullable(),
    })
    .nullable()
    .optional(),
  /**
   * bandeja (número de WhatsApp, `/v1/whatsapp/numbers/:id`) a la que pertenece esta vía;
   * null en Instagram/Messenger. En WhatsApp `isDefault` es el del NÚMERO. Aditivo.
   */
  numberId: uuidSchema.nullable().optional(),
  /**
   * caída ya avisada por la vigilancia (`down-watch.ts`) y todavía sin reconectar; null si
   * no hay. Misma regla que `route.downSince` de WhatsApp. Aditivo.
   */
  downSince: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
})
export type MessagingChannel = z.infer<typeof messagingChannelSchema>

export const messagingChannelCreateSchema = z.object({
  provider: messagingProviderSchema,
  name: z.string().trim().min(1).max(80).optional(),
  isDefault: z.boolean().default(false),
})
export type MessagingChannelCreateInput = z.infer<typeof messagingChannelCreateSchema>

const graphId = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, `${label} inválido`)

const metaAppFields = {
  accessToken: z.string().trim().min(20, 'Token de acceso inválido').max(1000),
  /** Secreto de la app para `X-Hub-Signature-256` (si falta: el del servidor). */
  appSecret: z.string().trim().min(8).max(200).optional(),
  /** Id de la app de Meta: los "echo" de esa app son mensajes del propio asistente. */
  appId: graphId('Id de la app').optional(),
  /** Token de verificación del webhook; si falta lo genera la API y lo devuelve una vez. */
  verifyToken: z.string().trim().min(8).max(200).optional(),
}

/**
 * Instagram Direct. `loginType`:
 *  - `instagram` (por defecto): API de Instagram con inicio de sesión de Instagram
 *    (graph.instagram.com, token de la cuenta profesional, `instagram_business_manage_messages`).
 *  - `facebook`: cuenta de Instagram vinculada a una página de Facebook (graph.facebook.com,
 *    token de la página, `instagram_manage_messages` + `pages_messaging`); exige `pageId`.
 */
export const instagramConnectSchema = z
  .object({
    provider: z.literal('instagram'),
    loginType: z.enum(['instagram', 'facebook']).default('instagram'),
    /** Id de la cuenta profesional (si falta se lee de `GET /me`). */
    igUserId: graphId('Id de la cuenta de Instagram').optional(),
    pageId: graphId('Id de la página').optional(),
    ...metaAppFields,
  })
  .refine((v) => v.loginType !== 'facebook' || Boolean(v.pageId), {
    message: 'Con una página de Facebook se necesita el id de la página',
    path: ['pageId'],
  })

/** Facebook Messenger: página + token de acceso de la página (`pages_messaging`). */
export const messengerConnectSchema = z.object({
  provider: z.literal('messenger'),
  pageId: graphId('Id de la página'),
  ...metaAppFields,
})

/** `connect` de cualquier canal (WhatsApp mantiene su contrato de whatsapp.ts). */
export const messagingConnectSchema = z.union([
  whatsappConnectSchema,
  instagramConnectSchema,
  messengerConnectSchema,
])
export type MessagingConnectInput = z.infer<typeof messagingConnectSchema>
export type InstagramConnectInput = z.infer<typeof instagramConnectSchema>
export type MessengerConnectInput = z.infer<typeof messengerConnectSchema>

/** Resultado de "Probar": credenciales verificadas contra el proveedor (sin enviar mensajes). */
export const channelVerifyResultSchema = z.object({
  id: uuidSchema,
  ok: z.boolean(),
  status: z.enum(['disconnected', 'connecting', 'connected', 'error']),
  /** Cuenta que respondió el proveedor (`@usuario`, nombre de la página o número). */
  account: z.string().nullable(),
  /** Mensaje en español si falló (sin datos sensibles). */
  error: z.string().nullable(),
  checkedAt: isoDateTimeSchema,
})
export type ChannelVerifyResult = z.infer<typeof channelVerifyResultSchema>
