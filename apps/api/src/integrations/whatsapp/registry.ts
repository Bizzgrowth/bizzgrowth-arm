import { type MessagingProvider, TWILIO_CONTENT_SID_RE } from '@inmobiliaria/contracts'
import { z } from 'zod'
import type { Env } from '../../config/env'
import type { HttpFetch } from '../http'
import { createMetaMessagingProvider } from '../meta-messaging/provider'
import { createEvolutionProvider } from './evolution'
import { createMetaProvider } from './meta'
import { createTwilioProvider } from './twilio'
import { ProviderError, TEMPLATE_NAMES, type WhatsAppProvider } from './types'

/*
 * Credenciales por proveedor (JSON cifrado en `whatsapp_channels.credentials_encrypted`, con
 * AAD `${tenantId}:whatsapp:${channelId}`) y fábrica de proveedores a partir de un canal.
 * Ningún dato de este archivo sale en respuestas HTTP.
 */

export const evolutionCredentialsSchema = z.object({
  /** Opcionales: si faltan se usan EVOLUTION_API_URL/EVOLUTION_API_KEY del servidor. */
  apiUrl: z.url().optional(),
  apiKey: z.string().min(8).optional(),
  /** SEC-40: token propio de la instancia (cabecera `apikey` del webhook y operaciones). */
  instanceToken: z.string().min(24).optional(),
  /** La instancia se creó con ese token (si no, opera con la clave global). */
  opsWithInstanceToken: z.boolean().optional(),
})

export const metaCredentialsSchema = z.object({
  phoneNumberId: z.string().regex(/^\d{5,30}$/),
  wabaId: z
    .string()
    .regex(/^\d{5,30}$/)
    .optional(),
  accessToken: z.string().min(20),
  /** Secreto de la app para la firma del webhook (si falta: META_APP_SECRET). */
  appSecret: z.string().min(8).optional(),
  /** idioma de las plantillas de ESTA vía (si falta: META_TEMPLATE_LANGUAGE). */
  templateLanguage: z.string().min(2).max(10).optional(),
})

export const twilioCredentialsSchema = z.object({
  accountSid: z.string().regex(/^AC[0-9a-fA-F]{32}$/),
  authToken: z.string().min(16),
  fromNumber: z.string().min(5),
  messagingServiceSid: z.string().optional(),
  contentSids: z
    .partialRecord(z.enum(TEMPLATE_NAMES), z.string().regex(TWILIO_CONTENT_SID_RE))
    .optional(),
})

const graphId = z.string().regex(/^\d{5,30}$/)

/** Instagram Direct (credenciales cifradas del canal). */
export const instagramCredentialsSchema = z.object({
  loginType: z.enum(['instagram', 'facebook']).default('instagram'),
  accessToken: z.string().min(20),
  /** Cuenta profesional de Instagram (`entry.id` de los webhooks). */
  igUserId: graphId,
  /** Solo `loginType = facebook`: página vinculada (rutas del Send API). */
  pageId: graphId.optional(),
  appSecret: z.string().min(8).optional(),
  appId: graphId.optional(),
})

/** Facebook Messenger: página + token de la página. */
export const messengerCredentialsSchema = z.object({
  pageId: graphId,
  accessToken: z.string().min(20),
  appSecret: z.string().min(8).optional(),
  appId: graphId.optional(),
})

export type InstagramCredentials = z.infer<typeof instagramCredentialsSchema>
export type MessengerCredentials = z.infer<typeof messengerCredentialsSchema>

export type EvolutionCredentials = z.infer<typeof evolutionCredentialsSchema>
export type MetaCredentials = z.infer<typeof metaCredentialsSchema>
export type TwilioCredentials = z.infer<typeof twilioCredentialsSchema>
export type ChannelCredentials =
  | EvolutionCredentials
  | MetaCredentials
  | TwilioCredentials
  | InstagramCredentials
  | MessengerCredentials

export const credentialSchemas = {
  evolution: evolutionCredentialsSchema,
  meta: metaCredentialsSchema,
  twilio: twilioCredentialsSchema,
  instagram: instagramCredentialsSchema,
  messenger: messengerCredentialsSchema,
} as const

/** Canal con credenciales descifradas, listo para construir su proveedor. */
export interface ChannelRuntime {
  id: string
  tenantId: string
  provider: MessagingProvider
  externalId: string | null
  credentials: Record<string, unknown> | null
  /** URL pública del webhook y secreto (solo al conectar Evolution). */
  webhookUrl?: string
  webhookSecret?: string
}

export interface ProviderDeps {
  env: Pick<
    Env,
    | 'EVOLUTION_API_URL'
    | 'EVOLUTION_API_KEY'
    | 'META_GRAPH_VERSION'
    | 'META_MESSAGING_GRAPH_VERSION'
    | 'META_TEMPLATE_LANGUAGE'
    | 'TWILIO_ACCOUNT_SID'
    | 'TWILIO_AUTH_TOKEN'
  >
  fetch: HttpFetch
  /** SEC-06: siempre en nombre del tenant del canal (storage propio/seed o externa segura). */
  loadMedia?: (
    url: string,
    scope: { tenantId: string; allowConversationMedia?: boolean },
  ) => Promise<{ data: Uint8Array; mimeType: string } | null>
}

export type ProviderFactory = (channel: ChannelRuntime) => WhatsAppProvider

/** ¿El servidor tiene lo necesario para este proveedor? (para mostrar "no configurado"). */
export function providerConfigured(provider: MessagingProvider, env: ProviderDeps['env']): boolean {
  if (provider === 'evolution') return Boolean(env.EVOLUTION_API_URL && env.EVOLUTION_API_KEY)
  // Meta y Twilio funcionan con credenciales del canal (Twilio también con las del servidor).
  return true
}

export function createProviderFactory(deps: ProviderDeps): ProviderFactory {
  const load = deps.loadMedia
  return (channel) => {
    const creds = channel.credentials ?? {}
    switch (channel.provider) {
      case 'evolution': {
        const c = evolutionCredentialsSchema.safeParse(creds)
        const apiUrl = (c.success ? c.data.apiUrl : undefined) ?? deps.env.EVOLUTION_API_URL
        const apiKey = (c.success ? c.data.apiKey : undefined) ?? deps.env.EVOLUTION_API_KEY
        if (!apiUrl || !apiKey) {
          throw new ProviderError(
            'not_configured',
            'Evolution API no está configurada en el servidor',
          )
        }
        if (!channel.externalId) throw new ProviderError('not_configured', 'Canal sin instancia')
        return createEvolutionProvider(
          {
            apiUrl,
            apiKey,
            instanceName: channel.externalId,
            instanceToken: c.success ? c.data.instanceToken : undefined,
            opsWithInstanceToken: c.success ? c.data.opsWithInstanceToken : undefined,
            webhookUrl: channel.webhookUrl,
            webhookSecret: channel.webhookSecret,
            loadMedia: load
              ? (url) => load(url, { tenantId: channel.tenantId, allowConversationMedia: true })
              : undefined,
          },
          deps.fetch,
        )
      }
      case 'meta': {
        const c = metaCredentialsSchema.safeParse(creds)
        if (!c.success) throw new ProviderError('not_configured', 'Canal de Meta sin credenciales')
        return createMetaProvider(
          {
            phoneNumberId: c.data.phoneNumberId,
            wabaId: c.data.wabaId,
            accessToken: c.data.accessToken,
            graphVersion: deps.env.META_GRAPH_VERSION,
            templateLanguage: c.data.templateLanguage ?? deps.env.META_TEMPLATE_LANGUAGE,
            loadMedia: load
              ? (url) => load(url, { tenantId: channel.tenantId, allowConversationMedia: true })
              : undefined,
          },
          deps.fetch,
        )
      }
      case 'twilio': {
        const merged = {
          accountSid: deps.env.TWILIO_ACCOUNT_SID,
          authToken: deps.env.TWILIO_AUTH_TOKEN,
          ...creds,
        }
        const c = twilioCredentialsSchema.safeParse(merged)
        if (!c.success)
          throw new ProviderError('not_configured', 'Canal de Twilio sin credenciales')
        return createTwilioProvider(c.data, deps.fetch)
      }
      case 'instagram': {
        const c = instagramCredentialsSchema.safeParse(creds)
        if (!c.success)
          throw new ProviderError('not_configured', 'Canal de Instagram sin credenciales')
        const pageId = c.data.loginType === 'facebook' ? c.data.pageId : undefined
        return createMetaMessagingProvider(
          {
            platform: 'instagram',
            host: pageId ? 'facebook' : 'instagram',
            accountId: pageId ?? c.data.igUserId,
            igUserId: c.data.igUserId,
            accessToken: c.data.accessToken,
            graphVersion: deps.env.META_MESSAGING_GRAPH_VERSION,
          },
          deps.fetch,
        )
      }
      case 'messenger': {
        const c = messengerCredentialsSchema.safeParse(creds)
        if (!c.success)
          throw new ProviderError('not_configured', 'Canal de Messenger sin credenciales')
        return createMetaMessagingProvider(
          {
            platform: 'messenger',
            host: 'facebook',
            accountId: c.data.pageId,
            accessToken: c.data.accessToken,
            graphVersion: deps.env.META_MESSAGING_GRAPH_VERSION,
          },
          deps.fetch,
        )
      }
    }
  }
}
