import { z } from 'zod'
import {
  aiAlertGroupsSchema,
  aiAlertsConfigSchema,
  aiAlertTargetInputSchema,
  aiAlertTargetSchema,
  aiAlertTargetUpdateSchema,
  aiAlertTestResultSchema,
} from '../ai-alerts'
import {
  assistantStateSchema,
  assistantVersionDetailSchema,
  assistantVersionQuerySchema,
  assistantVersionSummarySchema,
  assistantVersionsQuerySchema,
} from '../assistant/routes'
import { assistantUsageQuerySchema, assistantUsageSchema } from '../assistant/usage'
import { billingOverviewSchema, checkoutSchema, planSchema, redirectUrlSchema } from '../billing'
import { messagingChannelSchema } from '../channels'
import {
  dashboardChatAnswerSchema,
  dashboardChatInputSchema,
  dashboardChatMessageSchema,
  dashboardStatsSchema,
} from '../dashboard'
import { dashboardReportsQuerySchema, dashboardReportsSchema } from '../dashboard-reports'
import { assistantMenusConfigSchema, assistantMenusStateSchema } from '../menus'
import {
  generateBotPromptResultSchema,
  generateBotPromptSchema,
  tenantLogoResultSchema,
  tenantSchema,
  tenantUpdateSchema,
} from '../tenants'
import {
  legalAcceptanceResultSchema,
  legalAcceptanceSchema,
  profileUpdateSchema,
  userInviteResultSchema,
  userInviteSchema,
  userListQuerySchema,
  userSchema,
  userUpdateSchema,
} from '../users'
import { assistantVoiceConfigSchema, assistantVoiceStateSchema, voiceCatalogSchema } from '../voice'
import { channelStatusSchema, channelTemplatesSchema } from '../whatsapp'
import { created, defineRoutes, deleted, deletedCountSchema, items, json, page } from './types'

/** Respuesta de `GET /v1/dashboard/chat/history` (los 50 más recientes, en orden cronológico). */
export const dashboardChatHistorySchema = z.object({
  messages: z.array(dashboardChatMessageSchema),
})
export type DashboardChatHistory = z.infer<typeof dashboardChatHistorySchema>

const user = { response: json(userSchema) } as const
/** Campos del formulario de una imagen editable (avatar, logo): archivo, original y encuadre. */
const EDITABLE_IMAGE_FORM = ['file', 'source', 'crop'] as const

/**
 * Equipo, perfil, configuración de la inmobiliaria, asistente (lecturas), dashboard,
 * facturación y canales (lecturas). Las MUTACIONES del asistente y de los canales las declaran
 * sus paquetes (en curso): ver la lista de pendientes en `route-io.ts`.
 */
export const SETTINGS_ROUTE_IO = defineRoutes({
  // Equipo y perfil propio
  'GET /v1/users': { query: userListQuerySchema, response: page(userSchema) },
  'GET /v1/users/:id': user,
  'POST /v1/users/invite': { body: userInviteSchema, response: created(userInviteResultSchema) },
  'PATCH /v1/users/:id': { body: userUpdateSchema, ...user },
  'POST /v1/users/:id/resend-invite': { response: json(userInviteResultSchema) },
  'POST /v1/users/:id/deactivate': user,
  'POST /v1/users/:id/activate': user,
  'DELETE /v1/users/:id': { response: deleted },
  'PATCH /v1/users/me': { body: profileUpdateSchema, ...user },
  'POST /v1/users/me/avatar': { multipart: EDITABLE_IMAGE_FORM, ...user },
  'DELETE /v1/users/me/avatar': user,
  'POST /v1/users/me/legal-acceptance': {
    body: legalAcceptanceSchema,
    response: json(legalAcceptanceResultSchema),
  },

  // Configuración de la inmobiliaria
  'GET /v1/tenant': { response: json(tenantSchema) },
  'PATCH /v1/tenant': { body: tenantUpdateSchema, response: json(tenantSchema) },
  'GET /v1/tenant/ai-alerts': { response: json(aiAlertsConfigSchema) },
  'POST /v1/tenant/ai-alerts/targets': {
    body: aiAlertTargetInputSchema,
    response: created(aiAlertTargetSchema),
  },
  'PATCH /v1/tenant/ai-alerts/targets/:id': {
    body: aiAlertTargetUpdateSchema,
    response: json(aiAlertTargetSchema),
  },
  'DELETE /v1/tenant/ai-alerts/targets/:id': { response: deleted },
  'POST /v1/tenant/ai-alerts/targets/:id/test': { response: json(aiAlertTestResultSchema) },
  'GET /v1/tenant/ai-alerts/groups': { response: json(aiAlertGroupsSchema) },
  'POST /v1/tenant/logo': {
    multipart: EDITABLE_IMAGE_FORM,
    response: created(tenantLogoResultSchema),
  },
  'DELETE /v1/tenant/logo': { response: json(tenantSchema) },
  'POST /v1/tenant/bot-prompt/generate': {
    body: generateBotPromptSchema,
    response: json(generateBotPromptResultSchema),
  },

  // asistente configurable (lecturas; las mutaciones las declara su paquete)
  'GET /v1/assistant': { response: json(assistantStateSchema) },
  'GET /v1/assistant/versions': {
    query: assistantVersionsQuerySchema,
    response: page(assistantVersionSummarySchema),
  },
  'GET /v1/assistant/versions/:id': {
    query: assistantVersionQuerySchema,
    response: json(assistantVersionDetailSchema),
  },
  // consumo de la IA por mes (solo admin)
  'GET /v1/assistant/usage': {
    query: assistantUsageQuerySchema,
    response: json(assistantUsageSchema),
  },

  // voz del Empleado IA (ElevenLabs)
  'GET /v1/assistant/voice': { response: json(assistantVoiceStateSchema) },
  'PUT /v1/assistant/voice': {
    body: assistantVoiceConfigSchema,
    response: json(assistantVoiceStateSchema),
  },
  'GET /v1/assistant/voice/catalog': { response: json(voiceCatalogSchema) },
  // mensajes con opciones (menús) del Empleado IA
  'GET /v1/assistant/menus': { response: json(assistantMenusStateSchema) },
  'PUT /v1/assistant/menus': {
    body: assistantMenusConfigSchema,
    response: json(assistantMenusStateSchema),
  },

  // Dashboard
  'GET /v1/dashboard/stats': { response: json(dashboardStatsSchema) },
  // reportes por asesor y período.
  'GET /v1/dashboard/reports': {
    query: dashboardReportsQuerySchema,
    response: json(dashboardReportsSchema),
  },
  'POST /v1/dashboard/chat': {
    body: dashboardChatInputSchema,
    response: json(dashboardChatAnswerSchema),
  },
  'GET /v1/dashboard/chat/history': { response: json(dashboardChatHistorySchema) },
  'DELETE /v1/dashboard/chat/history': { response: json(deletedCountSchema) },

  // Facturación
  'GET /v1/billing': { response: json(billingOverviewSchema) },
  'GET /v1/billing/plans': { response: items(planSchema) },
  'POST /v1/billing/checkout': { body: checkoutSchema, response: json(redirectUrlSchema) },
  'POST /v1/billing/portal': { response: json(redirectUrlSchema) },

  // Canales (lecturas): WhatsApp, Instagram y Messenger comparten la forma generalizada
  'GET /v1/channels': { response: items(messagingChannelSchema) },
  'GET /v1/channels/:id/status': { response: json(channelStatusSchema) },
  'GET /v1/whatsapp/channels': { response: items(messagingChannelSchema) },
  'GET /v1/whatsapp/channels/:id/status': { response: json(channelStatusSchema) },
  'GET /v1/whatsapp/channels/:id/templates': { response: json(channelTemplatesSchema) },
  // bandejas (números) y sus vías → route-io/whatsapp-numbers.ts
})
