/*
 * Canales de mensajería por tenant: WhatsApp (Evolution, Meta Cloud API, Twilio), Instagram
 * Direct y Messenger (tabla histórica `whatsapp_channels`, columna `channel_type`). La API es la
 * ÚNICA dueña del estado del canal: lo cambian estas operaciones y los eventos del webhook
 * (Evolution CONNECTION_UPDATE / QRCODE_UPDATED). Credenciales cifradas (AES-256-GCM, AAD por
 * canal); nunca salen en respuestas.
 *
 * `/v1/whatsapp/channels` solo ve canales de WhatsApp (`types: ['whatsapp']`); `/v1/channels`
 * ve todos. Un id de otro tipo responde el mismo 404 que uno inexistente.
 *
 * Fachada: `shared.ts` (filas, cifrado, webhooks, estado), `crud.ts`, `connection.ts`
 * (conectar, estado, probar, desconectar), `templates.ts` (Content SIDs y prueba de envío) y
 * `resolve.ts` (uso interno: pipeline, notificaciones, jobs).
 */

export {
  channelStatus,
  connectChannel,
  disconnectChannel,
  metaAppSecretFor,
  verifyChannel,
} from './connection'
export { createChannel, deleteChannel, listChannels, updateChannel } from './crud'
export {
  channelForAccount,
  channelForWebhook,
  type ResolvedChannel,
  resolveChannel,
} from './resolve'
export {
  applyChannelEvent,
  type ChannelRow,
  type ChannelTypes,
  channelAad,
  decryptCredentials,
  hashSecret,
  providerHttpError,
  rowChannelType,
  secretMatches,
  sharedWebhookUrlFor,
  toRuntime,
  webhookUrlFor,
} from './shared'
export { channelTemplates, sendTestMessage, updateChannelTemplates } from './templates'
