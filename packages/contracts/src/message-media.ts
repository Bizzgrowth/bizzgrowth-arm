import { z } from 'zod'
import { isoDateTimeSchema, uuidSchema } from './common'
import { messageChoiceSchema, messageMenuSchema } from './menus/message'

/*
 * Mensajes ricos de la Bandeja (CANALES-Y-BANDEJA.md §14): tipo, multimedia con sus
 * versiones web, ubicación, contactos, vista previa de enlaces, cita, reacciones, estrella y
 * estados de edición/eliminación. Todos los campos son ADITIVOS en `messageSchema` (clientes
 * anteriores siguen leyendo `content`, `mediaUrl` y `mediaType`).
 *
 * Multimedia: todas las URL son PRIVADAS (`/media/<tenant>/whatsapp/…`); la API las firma solo
 * para quien tiene `conversations:read` en ese tenant (`sign-private-media.ts`). Este mismo
 * objeto `media` es el que reutiliza el perfil del contacto para listar fotos, videos,
 * audios y documentos de la conversación.
 */

export const MESSAGE_KINDS = [
  'text',
  'image',
  'sticker',
  'audio',
  'voice',
  'video',
  'document',
  'location',
  'contact',
  'unsupported',
] as const
export type MessageKind = (typeof MESSAGE_KINDS)[number]

/** `processing`: el servicio `media` aún prepara las versiones web (vista previa, audio AAC…). */
export const MESSAGE_MEDIA_STATUSES = ['ready', 'processing', 'failed'] as const
export type MessageMediaStatus = (typeof MESSAGE_MEDIA_STATUSES)[number]

export const messageMediaSchema = z.object({
  /** Original (descarga). HEIC, MOV, OGG… se conservan tal cual. */
  url: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative().nullable(),
  /** Nombre del archivo (documentos) saneado; null si el proveedor no lo trae. */
  name: z.string().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  /** Imagen que el navegador sí muestra (HEIC/TIFF → WebP); null = usar `url`. */
  previewUrl: z.string().nullable(),
  /** Miniatura liviana (≤ 480 px) para la burbuja. */
  thumbUrl: z.string().nullable(),
  /** Póster del video (un cuadro, liviano). */
  posterUrl: z.string().nullable(),
  /** Versión que suena/reproduce en TODOS los navegadores (audio AAC, video H.264). */
  playUrl: z.string().nullable(),
  /** Forma de onda (0–100, hasta 64 barras) de audios y notas de voz. */
  waveform: z.array(z.number().int().min(0).max(100)).max(64).nullable(),
  /** GIF/WebP/sticker animado. */
  animated: z.boolean(),
  /** Nota de voz (PTT). */
  voice: z.boolean(),
  /**
   * Lo que se ENVÍA al canal cuando el original no sirve (nota de voz OGG/Opus, foto HEIC → JPEG,
   * video MOV → MP4). Solo en salientes; null = el original.
   */
  sendUrl: z.string().nullable().optional(),
  /** Texto que el cliente escribió con el archivo (pie de foto). */
  caption: z.string().nullable(),
  /** Transcripción de la nota de voz (IA), si existe. */
  transcript: z.string().nullable(),
  /**
   * lo que la IA entendió de una imagen o un documento del cliente (descripción o resumen).
   * Solo lo ve el equipo en la Bandeja; ausente en los mensajes anteriores.
   */
  aiSummary: z.string().nullable().optional(),
  status: z.enum(MESSAGE_MEDIA_STATUSES),
  /**
   * el archivo de audio se borró por retención (90 días, `AUDIO_RETENTION_DAYS`); la
   * transcripción se conserva. `url` queda vacía: la Bandeja muestra el texto y «el audio ya
   * no está disponible».
   */
  expired: z.boolean().optional(),
})
export type MessageMedia = z.infer<typeof messageMediaSchema>

export const messageLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: z.string().nullable(),
  address: z.string().nullable(),
})
export type MessageLocation = z.infer<typeof messageLocationSchema>

export const messageContactSchema = z.object({
  name: z.string(),
  phones: z.array(z.string()).max(10),
  organization: z.string().nullable(),
})
export type MessageContact = z.infer<typeof messageContactSchema>

/** Vista previa de un enlace (la obtiene el servidor con protección SSRF; la imagen es privada). */
export const linkPreviewSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  siteName: z.string().nullable(),
  imageUrl: z.string().nullable(),
})
export type LinkPreview = z.infer<typeof linkPreviewSchema>

export const messageQuoteSchema = z.object({
  /** Mensaje citado en el CRM (null si no se conoce: anterior a la conexión). */
  id: uuidSchema.nullable(),
  preview: z.string(),
  kind: z.enum(MESSAGE_KINDS).nullable(),
  fromCustomer: z.boolean().nullable(),
  /** en un GRUPO, quién escribió el mensaje citado (nombre o celular enmascarado). */
  authorName: z.string().nullable().optional(),
})
export type MessageQuote = z.infer<typeof messageQuoteSchema>

export const messageReactionSchema = z.object({
  emoji: z.string().min(1).max(16),
  by: z.enum(['customer', 'team']),
  userId: uuidSchema.nullable(),
  at: isoDateTimeSchema,
  /**
   * en un GRUPO cada participante reacciona aparte: clave opaca del participante (nunca su
   * celular) y su nombre de WhatsApp.
   */
  participant: z.string().max(80).optional(),
  name: z.string().max(120).nullable().optional(),
})
export type MessageReaction = z.infer<typeof messageReactionSchema>

/** `customer` = el cliente · `phone` = un asesor desde el celular · `crm` = desde el CRM. */
export const MESSAGE_DELETED_VIA = ['customer', 'phone', 'crm'] as const
export type MessageDeletedVia = (typeof MESSAGE_DELETED_VIA)[number]

/** Una versión anterior de un mensaje (visible para el equipo, con vía y autor). */
export const messageRevisionSchema = z.object({
  id: uuidSchema,
  /** Texto ANTES del cambio (vacío si quien mira no puede ver lo eliminado/oculto). */
  content: z.string(),
  action: z.enum(['edit', 'delete', 'hide', 'restore']),
  by: z.enum(['customer', 'team']),
  /** por dónde (null en lo anterior al registro, sin dato). */
  via: z.enum(MESSAGE_DELETED_VIA).nullable().optional(),
  userId: uuidSchema.nullable(),
  /** nombre de quien lo hizo desde el CRM. */
  userName: z.string().nullable().optional(),
  at: isoDateTimeSchema,
})
export type MessageRevision = z.infer<typeof messageRevisionSchema>

/** Campos aditivos del mensaje rico (se mezclan en `messageSchema`). */
export const richMessageFields = {
  kind: z.enum(MESSAGE_KINDS).optional(),
  media: messageMediaSchema.nullable().optional(),
  location: messageLocationSchema.nullable().optional(),
  contacts: z.array(messageContactSchema).nullable().optional(),
  linkPreview: linkPreviewSchema.nullable().optional(),
  quoted: messageQuoteSchema.nullable().optional(),
  reactions: z.array(messageReactionSchema).optional(),
  /** Destacado por MÍ (estrella personal de cada usuario). */
  starred: z.boolean().optional(),
  forwarded: z.boolean().optional(),
  /** aviso automático (confirmación, recordatorio…) entregado al cliente; marca discreta. */
  automatic: z.boolean().optional(),
  /** el mensaje salió con opciones (botones, lista o menú numerado). */
  menu: messageMenuSchema.nullable().optional(),
  /** el cliente eligió una opción de un menú («Eligió: Ver fotos»). */
  choice: messageChoiceSchema.nullable().optional(),
  editedAt: isoDateTimeSchema.nullable().optional(),
  /**
   * Eliminado para todos (por el cliente o el equipo). Para quien no es admin, `content` llega
   * vacío y `media` en null; el admin ve el original (auditoría).
   */
  deletedAt: isoDateTimeSchema.nullable().optional(),
  deletedBy: z.enum(['customer', 'team']).nullable().optional(),
  /** Eliminado «para mí» (oculto en el CRM): se ve como «Mensaje oculto por …», expandible. */
  hiddenAt: isoDateTimeSchema.nullable().optional(),
  // ---- trazabilidad (CANALES-Y-BANDEJA.md §15)
  /** Por dónde se eliminó: el cliente, un asesor desde el celular o desde el CRM. */
  deletedVia: z.enum(MESSAGE_DELETED_VIA).nullable().optional(),
  deletedByUserId: uuidSchema.nullable().optional(),
  /** Nombre de quien lo eliminó desde el CRM (para «Eliminado para todos por …»). */
  deletedByName: z.string().nullable().optional(),
  hiddenBy: uuidSchema.nullable().optional(),
  hiddenByName: z.string().nullable().optional(),
  /**
   * El contenido de este mensaje eliminado u oculto NO se envía a quien lo mira (Configuración ›
   * Bandeja › «Quién ve lo eliminado»): `content` llega vacío y `media` en null.
   */
  contentWithheld: z.boolean().optional(),
  /** Historial de ediciones y eliminaciones (versión anterior, autor y hora), en orden. */
  revisions: z.array(messageRevisionSchema).optional(),
  /** «Info del mensaje» (salientes): cuándo lo confirmó el canal, lo entregó y lo leyó. */
  sentAt: isoDateTimeSchema.nullable().optional(),
  deliveredAt: isoDateTimeSchema.nullable().optional(),
  readAt: isoDateTimeSchema.nullable().optional(),
}

/** Primer enlace http(s) de un texto (el que lleva vista previa). */
export function firstLinkOf(text: string): string | null {
  const m = /\bhttps?:\/\/[^\s<>"'`]+/i.exec(text)
  if (!m) return null
  return m[0].replace(/[),.;:!?]+$/, '')
}

/** Texto corto de un mensaje para listas, citas y notificaciones. */
export function messagePreviewOf(m: {
  kind?: MessageKind | null
  content: string
  media?: { caption: string | null; name: string | null } | null
  deletedAt?: string | null
}): string {
  if (m.deletedAt) return 'Mensaje eliminado'
  const caption = m.media?.caption?.trim()
  switch (m.kind) {
    case 'image':
      return caption ? `📷 ${caption}` : '📷 Foto'
    case 'sticker':
      return '💟 Sticker'
    case 'voice':
      return '🎤 Nota de voz'
    case 'audio':
      return '🎧 Audio'
    case 'video':
      return caption ? `🎬 ${caption}` : '🎬 Video'
    case 'document':
      return `📄 ${m.media?.name ?? 'Documento'}`
    case 'location':
      return '📍 Ubicación'
    case 'contact':
      return '👤 Contacto'
    default:
      return m.content
  }
}
