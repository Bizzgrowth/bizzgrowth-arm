import {
  type LinkPreview,
  linkPreviewSchema,
  MESSAGE_DELETED_VIA,
  MESSAGE_KINDS,
  type Message,
  type MessageChoice,
  type MessageContact,
  type MessageDeletedVia,
  type MessageKind,
  type MessageLocation,
  type MessageMedia,
  type MessageMenu,
  type MessageReaction,
  messageChoiceSchema,
  messageContactSchema,
  messageLocationSchema,
  messageMediaSchema,
  messageMenuSchema,
  messageReactionSchema,
} from '@inmobiliaria/contracts'
import { z } from 'zod'
import type { messages } from '../../db/schema'

/*
 * Mensaje rico: lo guardado en `messages.kind/media/details/reactions…` → contrato.
 * Tolerante: lo que no valide se descarta campo a campo (un JSON viejo o a medias no rompe el
 * historial). Los mensajes anteriores (solo `media_url` + `media_type`) se muestran igual.
 */

type MessageRow = typeof messages.$inferSelect

export interface MessageDetails {
  location?: MessageLocation | null
  contacts?: MessageContact[] | null
  linkPreview?: LinkPreview | null
  /** Vista previa ya intentada (no se repite si el sitio no respondió). */
  linkPreviewTried?: boolean
  /** Cita guardada (por si el original se borra o es anterior a la conexión). */
  quotedPreview?: string | null
  /** aviso automático entregado al cliente (no lo escribió la IA ni una persona). */
  automatic?: boolean
  notice?: string | null
  /** salió con opciones (botones, lista o menú numerado) y hasta cuándo valen. */
  menu?: MessageMenu | null
  /** el cliente eligió una opción de un menú. */
  choice?: MessageChoice | null
}

const detailsSchema = z.object({
  location: messageLocationSchema.nullable().optional().catch(null),
  contacts: z.array(messageContactSchema).nullable().optional().catch(null),
  linkPreview: linkPreviewSchema.nullable().optional().catch(null),
  linkPreviewTried: z.boolean().optional().catch(false),
  quotedPreview: z.string().nullable().optional().catch(null),
  automatic: z.boolean().optional().catch(false),
  notice: z.string().nullable().optional().catch(null),
  menu: messageMenuSchema.nullable().optional().catch(null),
  choice: messageChoiceSchema.nullable().optional().catch(null),
})

export const readDetails = (raw: unknown): MessageDetails => {
  const r = detailsSchema.safeParse(raw ?? {})
  return r.success ? r.data : {}
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
}

/** Multimedia histórica (solo `media_url`): mismo objeto con lo que se sabe. */
function legacyMedia(url: string, type: string | null): MessageMedia {
  const ext = url.split(/[?#]/)[0]?.split('.').pop()?.toLowerCase() ?? ''
  return {
    url,
    mime: EXT_MIME[ext] ?? (type === 'audio' ? 'audio/ogg' : 'application/octet-stream'),
    size: null,
    name: null,
    width: null,
    height: null,
    durationMs: null,
    previewUrl: null,
    thumbUrl: null,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: false,
    caption: null,
    transcript: null,
    status: 'ready',
  }
}

export function readMedia(row: Pick<MessageRow, 'media' | 'mediaUrl' | 'mediaType'>) {
  const parsed = messageMediaSchema.safeParse(row.media)
  if (parsed.success) return parsed.data
  return row.mediaUrl ? legacyMedia(row.mediaUrl, row.mediaType) : null
}

const KINDS = new Set<string>(MESSAGE_KINDS)
const DELETED_VIA = new Set<string>(MESSAGE_DELETED_VIA)

export function kindOf(row: Pick<MessageRow, 'kind' | 'mediaType' | 'mediaUrl'>): MessageKind {
  if (row.kind && KINDS.has(row.kind)) return row.kind as MessageKind
  if (row.mediaUrl && row.mediaType && KINDS.has(row.mediaType)) return row.mediaType as MessageKind
  return 'text'
}

export function readReactions(raw: unknown): MessageReaction[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((r) => {
    const p = messageReactionSchema.safeParse(r)
    return p.success ? [p.data] : []
  })
}

/** Campos ricos del contrato (sin cita ni estrella: dependen de otras filas / del usuario). */
export function richFieldsOf(row: MessageRow): Partial<Message> {
  const d = readDetails(row.details)
  return {
    kind: kindOf(row),
    media: readMedia(row),
    location: d.location ?? null,
    contacts: d.contacts ?? null,
    linkPreview: d.linkPreview ?? null,
    reactions: readReactions(row.reactions),
    forwarded: row.forwarded,
    automatic: d.automatic ?? false,
    menu: d.menu ?? null,
    choice: d.choice ?? null,
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    deletedBy: row.deletedBy === 'customer' || row.deletedBy === 'team' ? row.deletedBy : null,
    hiddenAt: row.hiddenAt?.toISOString() ?? null,
    // trazabilidad e «Info del mensaje».
    deletedVia: DELETED_VIA.has(row.deletedVia ?? '')
      ? (row.deletedVia as MessageDeletedVia)
      : row.deletedAt
        ? row.deletedBy === 'customer'
          ? 'customer'
          : 'phone'
        : null,
    deletedByUserId: row.deletedByUserId,
    hiddenBy: row.hiddenBy,
    sentAt: row.sentAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    readAt: row.readAt?.toISOString() ?? null,
    quoted:
      row.replyToId || d.quotedPreview
        ? { id: row.replyToId, preview: d.quotedPreview ?? '', kind: null, fromCustomer: null }
        : null,
  }
}

/**
 * lo eliminado (por el cliente, desde el celular o el CRM) y lo oculto «para mí» SE VE con
 * su contenido (trazabilidad). Solo si Configuración › Bandeja limita quién lo ve, quien no puede
 * recibe la marca sin el contenido ni el archivo (`contentWithheld`).
 */
export function withholdRemoved(msg: Message, canSeeRemoved: boolean): Message {
  if ((!msg.deletedAt && !msg.hiddenAt) || canSeeRemoved) return msg
  return {
    ...msg,
    content: '',
    mediaUrl: null,
    media: null,
    location: null,
    contacts: null,
    linkPreview: null,
    quoted: null,
    contentWithheld: true,
    revisions: msg.revisions?.map((r) => ({ ...r, content: '' })),
  }
}
