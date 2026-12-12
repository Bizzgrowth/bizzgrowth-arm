import type { MessagingProvider } from './enums'

/*
 * Capacidades de la Bandeja POR VÍA (CANALES-Y-BANDEJA.md §14). Fuente única para la API
 * (rechaza lo que la vía no permite con 422 UNSUPPORTED_BY_PROVIDER) y la web (lo muestra
 * deshabilitado con la explicación). Una línea con dos vías (QR + Cloud API) usa la
 * capacidad de su vía ACTIVA.
 *
 * Verificado en la documentación oficial:
 *  - Evolution API v2.3.x: código fuente oficial `EvolutionAPI/evolution-api`
 *    (`src/api/routes/sendMessage.router.ts`, `chat.router.ts`, `dto/sendMessage.dto.ts`,
 *    `dto/chat.dto.ts`): sendMedia, sendWhatsAppAudio (nota de voz `ptt`, convierte a Opus),
 *    sendSticker, sendReaction, `quoted`, deleteMessageForEveryone (DELETE), updateMessage,
 *    markMessageAsRead; eventos MESSAGES_UPDATE / MESSAGES_DELETE / MESSAGES_EDITED / SEND_MESSAGE.
 *    Los límites de tiempo son los de WhatsApp (editar 15 min; eliminar para todos ≈ 2 días).
 *  - Meta Cloud API: `developers.facebook.com/docs/whatsapp/cloud-api/reference/media` (imagen
 *    JPEG/PNG 5 MB, video MP4/3GP H.264+AAC 16 MB, audio 16 MB, documento 100 MB, sticker WebP),
 *    `messages/audio-messages` (nota de voz = OGG/Opus con `audio.voice: true`),
 *    `messages/reaction-messages`, `reference/messages` (`context.message_id`),
 *    `guides/mark-message-as-read`, `webhooks/reference/messages/status` (sent/delivered/read).
 *    Editar y eliminar para todos: NO documentados (no existen en la Cloud API).
 *  - Twilio WhatsApp: `twilio.com/docs/whatsapp/guidance-whatsapp-media-messages` (imagen 5 MB,
 *    resto 16 MB; documentos sin pie de foto). Reacciones, citas, editar y borrar: no documentados.
 *  - Instagram (Instagram API with Instagram Login › messaging-api): imagen PNG/JPEG 8 MB, audio
 *    y video 25 MB, archivo PDF 25 MB, reacción `sender_action: react|unreact`, cita
 *    `reply_to.mid`. Editar/eliminar: no documentados.
 *  - Messenger (Send API, sender actions): imagen, audio, video y archivo; reacciones y
 *    `reply_to.mid`. Editar/eliminar: no documentados.
 */

export const MESSAGING_FEATURES = [
  'image',
  'video',
  'audio',
  'document',
  'voice',
  'reply',
  'react',
  'edit',
  'deleteForEveryone',
  'markRead',
  'forward',
] as const
export type MessagingFeature = (typeof MESSAGING_FEATURES)[number]

export type AttachmentKind = 'image' | 'video' | 'audio' | 'document' | 'voice'

export interface ProviderCapabilities {
  /** Funciones de la vía: `true` o la explicación de por qué no (en español, para la UI). */
  features: Readonly<Record<MessagingFeature, true | string>>
  /** Tamaño máximo que acepta la vía por tipo de adjunto (bytes). */
  maxBytes: Readonly<Record<AttachmentKind, number>>
  /** Minutos para editar / eliminar para todos tras enviar (null = no aplica). */
  editWindowMinutes: number | null
  deleteWindowMinutes: number | null
  /** El documento admite pie de foto (Twilio no). */
  documentCaption: boolean
}

const MB = 1024 * 1024

const META_NO_EDIT = 'La API oficial de WhatsApp (Meta) no permite editar mensajes enviados.'
const META_NO_DELETE =
  'La API oficial de WhatsApp (Meta) no permite eliminar mensajes para todos. Puedes eliminarlo solo en el CRM.'
const TWILIO = 'Twilio no permite esta acción en WhatsApp.'
const IG_NO = 'Instagram no permite editar ni eliminar mensajes desde la API.'
const FB_NO = 'Messenger no permite editar ni eliminar mensajes desde la API.'

/** Límites de WhatsApp para editar y eliminar para todos (ventanas de la app oficial). */
export const WHATSAPP_EDIT_WINDOW_MINUTES = 15
export const WHATSAPP_DELETE_WINDOW_MINUTES = 48 * 60

export const MESSAGING_CAPABILITIES: Readonly<Record<MessagingProvider, ProviderCapabilities>> = {
  evolution: {
    features: {
      image: true,
      video: true,
      audio: true,
      document: true,
      voice: true,
      reply: true,
      react: true,
      edit: true,
      deleteForEveryone: true,
      markRead: true,
      forward: true,
    },
    // El archivo viaja en base64 a Evolution (red interna): topes prudentes.
    maxBytes: { image: 16 * MB, video: 50 * MB, audio: 16 * MB, voice: 16 * MB, document: 50 * MB },
    editWindowMinutes: WHATSAPP_EDIT_WINDOW_MINUTES,
    deleteWindowMinutes: WHATSAPP_DELETE_WINDOW_MINUTES,
    documentCaption: true,
  },
  meta: {
    features: {
      image: true,
      video: true,
      audio: true,
      document: true,
      voice: true,
      reply: true,
      react: true,
      edit: META_NO_EDIT,
      deleteForEveryone: META_NO_DELETE,
      markRead: true,
      forward: true,
    },
    maxBytes: { image: 5 * MB, video: 16 * MB, audio: 16 * MB, voice: 16 * MB, document: 100 * MB },
    editWindowMinutes: null,
    deleteWindowMinutes: null,
    documentCaption: true,
  },
  twilio: {
    features: {
      image: true,
      video: true,
      audio: true,
      document: true,
      voice: true,
      reply: TWILIO,
      react: TWILIO,
      edit: TWILIO,
      deleteForEveryone: TWILIO,
      markRead: TWILIO,
      forward: true,
    },
    maxBytes: { image: 5 * MB, video: 16 * MB, audio: 16 * MB, voice: 16 * MB, document: 16 * MB },
    editWindowMinutes: null,
    deleteWindowMinutes: null,
    documentCaption: false,
  },
  instagram: {
    features: {
      image: true,
      video: true,
      audio: true,
      document: true,
      voice: true,
      reply: true,
      react: true,
      edit: IG_NO,
      deleteForEveryone: IG_NO,
      markRead: 'Instagram no permite marcar como leído desde la API.',
      forward: true,
    },
    maxBytes: { image: 8 * MB, video: 25 * MB, audio: 25 * MB, voice: 25 * MB, document: 25 * MB },
    editWindowMinutes: null,
    deleteWindowMinutes: null,
    documentCaption: true,
  },
  messenger: {
    features: {
      image: true,
      video: true,
      audio: true,
      document: true,
      voice: true,
      reply: true,
      react: true,
      edit: FB_NO,
      deleteForEveryone: FB_NO,
      markRead: true,
      forward: true,
    },
    maxBytes: { image: 25 * MB, video: 25 * MB, audio: 25 * MB, voice: 25 * MB, document: 25 * MB },
    editWindowMinutes: null,
    deleteWindowMinutes: null,
    documentCaption: true,
  },
}

/** Instagram solo acepta documentos PDF (messaging-api). */
export const INSTAGRAM_DOCUMENT_MIME = ['application/pdf'] as const

/** `true` o la razón (texto) por la que la vía no permite la función. */
export function providerAllows(
  provider: MessagingProvider | null | undefined,
  feature: MessagingFeature,
): true | string {
  if (!provider) return 'No hay una vía conectada para esta conversación.'
  return MESSAGING_CAPABILITIES[provider].features[feature]
}

/**
 * ¿Sigue dentro del plazo para editar/eliminar para todos? `sentAt` = fecha del mensaje.
 * null = la vía no tiene plazo (o no lo permite: lo decide `providerAllows`).
 */
export function withinWindow(minutes: number | null, sentAt: Date | string, now: Date): boolean {
  if (minutes === null) return true
  return now.getTime() - new Date(sentAt).getTime() <= minutes * 60_000
}

/** Tipo de adjunto a partir del MIME del archivo (documento si no es foto/video/audio). */
export function attachmentKindOf(mime: string): Exclude<AttachmentKind, 'voice'> {
  const m = mime.toLowerCase()
  // SVG es texto con scripts posibles: siempre documento (nunca se muestra como imagen).
  if (m.startsWith('image/') && m !== 'image/svg+xml') return 'image'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  return 'document'
}
