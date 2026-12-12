import type {
  ChannelType,
  MessagingProvider as MessagingProviderKind,
  WhatsappChannelStatus,
} from '@inmobiliaria/contracts'
import {
  type OptionsMessage,
  WHATSAPP_TEMPLATE_NAMES,
  type WhatsappTemplateName,
} from '@inmobiliaria/contracts'
import type { WhatsappIdentity } from './identity'

/**
 * Contrato común de los proveedores de mensajería: WhatsApp (Evolution API, Meta Cloud API,
 * Twilio), Instagram Direct y Facebook Messenger (integrations/meta-messaging). El pipeline de
 * mensajes, las notificaciones y los jobs solo conocen esta interfaz.
 */

export type InboundType =
  | 'text'
  | 'image'
  | 'audio'
  | 'video'
  | 'document'
  | 'button'
  | 'location'
  | 'sticker'
  /** Instagram/Messenger: reacción (❤️…) a un mensaje. No genera respuesta. */
  | 'reaction'
  /** Instagram: el cliente mencionó a la cuenta en SU historia. Se registra sin respuesta. */
  | 'story_mention'
  /** Instagram/Messenger: publicación, reel o enlace compartido. */
  | 'share'
  | 'unknown'

/** Referencia a la multimedia de un mensaje entrante (se descarga con `downloadMedia`). */
export interface MediaRef {
  /** Evolution: id del mensaje · Meta: media id · Twilio / Instagram / Messenger: URL del recurso. */
  id: string
  mimeType?: string
  filename?: string
  caption?: string
  /** Nota de voz (audio PTT). */
  voice?: boolean
  /** B7: tamaño que declara el remitente (bytes); se valida ANTES de descargar. */
  size?: number
}

/** Mensaje entrante normalizado (igual para todos los proveedores). */
export interface InboundMessage {
  tenantId: string
  channelId: string
  provider: MessagingProviderKind
  /** Tipo de canal (por defecto WhatsApp: los mensajes encolados antes del cambio no lo traen). */
  channelType?: ChannelType
  /**
   * Identidad del remitente en el canal. WhatsApp: la clave de `identity.ts` (E.164 si se conoce;
   * si WhatsApp ocultó el número, el JID `<lid>@lid` de Evolution o el BSUID de Meta; los
   * trabajos encolados pueden traer `+lid<dígitos>`). Instagram: IGSID.
   * Messenger: PSID.
   */
  from: string
  /** (WhatsApp): teléfono, LID y BSUID que trajo el mensaje (ausente en trabajos viejos). */
  waIdentity?: WhatsappIdentity | null
  /** Dirección a la que se responde en el proveedor (JID de Evolution, número, IGSID o PSID). */
  replyTo: string
  messageId: string
  type: InboundType
  text: string
  mediaRef: MediaRef | null
  fromMe: boolean
  isGroup: boolean
  /** Payload del botón (quick reply), p. ej. `confirm:<appointmentId>`. */
  buttonPayload: string | null
  senderName: string | null
  timestamp: Date
  /** Mensaje citado (respuesta a otro mensaje). */
  quotedText?: string | null
  location?: { latitude: number; longitude: number } | null
  /** Instagram y WhatsApp (Meta): `@usuario` del remitente si el webhook o el perfil lo trae. */
  senderHandle?: string | null
  /**
   * Instagram/Messenger `is_echo`: mensaje ENVIADO por la cuenta (asistente o una persona desde
   * la app de Meta). `appId` = app que lo envió (null = app de Instagram/Facebook o Business Suite).
   */
  echo?: { appId: string | null } | null
  /** Reacción a un mensaje (`type = reaction`). */
  reaction?: { action: 'react' | 'unreact'; emoji: string | null; mid: string | null } | null
  /** Respuesta a una historia de la cuenta (Instagram). */
  storyReply?: { id: string | null; url: string | null } | null
  /** El cliente borró ("anuló") el mensaje (Instagram `is_deleted`). */
  deleted?: boolean
  /** id (en el proveedor) del mensaje citado. */
  quotedId?: string | null
  /** autor del mensaje citado (JID `…@s.whatsapp.net` o `…@lid`; en grupos). */
  quotedParticipant?: string | null
  /** JIDs mencionados con @ (`contextInfo.mentionedJid`, en grupos por LID o teléfono). */
  mentions?: string[] | null
  /** nombre y dirección del lugar compartido. */
  locationName?: string | null
  locationAddress?: string | null
  /** contactos compartidos (vCard). */
  contacts?: { name: string; phones: string[]; organization: string | null }[] | null
}

/**
 * cambios sobre un mensaje YA enviado o recibido, por su id en el proveedor (no generan
 * respuesta): estado de entrega/lectura, edición, borrado para todos y reacción. `fromMe` = el
 * mensaje cambiado es de la cuenta (lo envió el equipo o el asistente).
 */
export type MessageUpdate =
  | {
      kind: 'status'
      id: string
      status: 'sent' | 'delivered' | 'read' | 'failed'
      /**
       * (Evolution): LID del destinatario cuando la confirmación de un mensaje PROPIO llega
       * firmada con `<lid>[:dispositivo]@lid`. Prueba de WhatsApp de que ese LID es el número al
       * que se envió: el CRM lo guarda en el contacto para que su respuesta caiga en el mismo chat.
       */
      lid?: string
    }
  | { kind: 'edit'; id: string; text: string; fromMe: boolean }
  | { kind: 'delete'; id: string; fromMe: boolean }
  /**
   * Reacción: `fromMe` = la puso la cuenta (desde el celular); si no, el cliente. en un GRUPO
   * (Evolution), quién reaccionó (`participant`, JID) y su nombre de WhatsApp.
   */
  | {
      kind: 'reaction'
      id: string
      emoji: string | null
      fromMe: boolean
      participant?: string
      participantName?: string
    }

/** Referencia a un mensaje en el proveedor (para reaccionar, editar, borrar o citar). */
export interface ProviderMessageRef {
  id: string
  /** El mensaje es de la cuenta (lo enviamos nosotros). */
  fromMe: boolean
  /** Texto del mensaje (Evolution lo pide para citar). */
  text?: string
  /**
   * En un GRUPO, quién escribió el mensaje (`…@lid` o `…@s.whatsapp.net`). WhatsApp lo exige para
   * citar en grupos: sin él Evolution pone el grupo como autor y el celular muestra la burbuja vacía
   *.
   */
  participant?: string
}

/** Eventos de estado del canal (Evolution: CONNECTION_UPDATE / QRCODE_UPDATED). */
export type ChannelEvent =
  | { kind: 'connection'; status: WhatsappChannelStatus; phoneNumber?: string | null }
  | { kind: 'qrcode'; qrCode: string }

export interface ParsedWebhook {
  messages: Omit<InboundMessage, 'tenantId' | 'channelId'>[]
  events: ChannelEvent[]
  /** estados, ediciones, borrados y reacciones (se aplican sin pasar por la IA). */
  updates?: MessageUpdate[]
  /**
   * (Evolution): reacciones de una PERSONA como mensaje `reaction` (quién, chat, id del mensaje
   * reaccionado y emoji). Solo las toma el copiloto (👍/👎 sobre su resumen); la Bandeja usa `updates`.
   */
  reactions?: Omit<InboundMessage, 'tenantId' | 'channelId'>[]
  /** «escribiendo…» / «grabando…» del cliente (Evolution `PRESENCE_UPDATE`). */
  presence?: { jid: string; alt?: string; state: 'composing' | 'recording' | 'paused' }[]
  /** llamadas que entraron a la línea por QR (Evolution `CALL`; no se pueden contestar). */
  calls?: InboundCall[]
}

/** una llamada de WhatsApp que entró a la línea (Baileys `call`). */
export interface InboundCall {
  id: string
  /** JID de quien llama (`…@s.whatsapp.net` o `…@lid`). */
  from: string
  /** offer | ringing | timeout | reject | accept | terminate. */
  status: string
  isGroup: boolean
  isVideo: boolean
}

export interface SendResult {
  messageId: string | null
}

export type MediaKind = 'image' | 'video' | 'audio' | 'document'

export interface OutboundMedia {
  url: string
  type: MediaKind
  caption?: string
  filename?: string
  mimeType?: string
  /** nota de voz (WhatsApp `ptt`; Meta `audio.voice`). El audio debe ser OGG/Opus. */
  voice?: boolean
}

/** Las 8 plantillas heredadas (aprobadas en Meta; en otros proveedores → texto/Content SID). */
/** Catálogo único de plantillas: packages/contracts (whatsapp.ts). */
export const TEMPLATE_NAMES = WHATSAPP_TEMPLATE_NAMES
export type TemplateName = WhatsappTemplateName

export interface TemplateButton {
  /** Texto visible del botón (debe coincidir con la plantilla aprobada). */
  title: string
  /** Payload que vuelve en el webhook (`action:appointmentId`). */
  payload: string
}

export interface TemplateMessage {
  /**
   * Las heredadas + `retomar_conversacion` (reapertura de un asesor desde la bandeja) +
   * `seguimiento_cliente` (seguimiento en frío por la API oficial fuera de 24 h).
   */
  name: TemplateName | 'retomar_conversacion' | 'seguimiento_cliente'
  /** Parámetros posicionales del cuerpo ({{1}}, {{2}}…). */
  params: string[]
  /** Botones quick reply (índices 0..n en la plantilla). */
  buttons?: TemplateButton[]
  /** Texto equivalente para proveedores sin plantillas (Evolution) o sin Content SID. */
  fallbackText: string
}

export interface ConnectState {
  status: WhatsappChannelStatus
  qrCode: string | null
  pairingCode: string | null
  phoneNumber: string | null
  /** Identificador externo resultante (instancia Evolution, phone_number_id, sender, cuenta de Instagram, página). */
  externalId?: string | null
  /** Instagram `@usuario` / nombre de la página de Messenger. */
  accountHandle?: string | null
  /** Datos NO secretos que el proveedor aprendió al conectar y hay que guardar en la vía. */
  credentialsPatch?: Record<string, unknown>
  /** Meta: calidad del número (`GREEN|YELLOW|RED`). */
  qualityRating?: string | null
}

export interface ProviderCapabilities {
  groups: boolean
  templates: boolean
  presence: boolean
  qr: boolean
  /**
   * Instagram/Messenger: solo se puede escribir dentro de la ventana de 24 h desde el último
   * mensaje del cliente (o 7 días con la etiqueta HUMAN_AGENT para respuestas humanas).
   */
  messagingWindow?: boolean
  /** Extensiones de imagen que acepta el canal (sin restricción si falta). Instagram: PNG/JPEG. */
  imageFormats?: readonly string[]
}

/** Opciones de envío de los canales con ventana (Instagram/Messenger). */
export interface SendOptions {
  /**
   * Respuesta de una PERSONA del equipo fuera de las 24 h (y dentro de 7 días): se envía con
   * `messaging_type=MESSAGE_TAG` + `tag=HUMAN_AGENT`. Nunca para mensajes del asistente.
   */
  humanAgent?: boolean
  /** responder citando este mensaje (si la vía lo permite). */
  replyTo?: ProviderMessageRef
  /** `false` = sin tarjeta de vista previa del enlace (p. ej. el aviso de privacidad). */
  linkPreview?: boolean
}

/** Perfil público del remitente (Instagram/Messenger). */
export interface SenderProfile {
  name: string | null
  handle: string | null
}

export interface MessagingProvider {
  readonly kind: MessagingProviderKind
  readonly capabilities: ProviderCapabilities
  sendText(to: string, text: string, opts?: SendOptions): Promise<SendResult>
  sendMedia(to: string, media: OutboundMedia, opts?: SendOptions): Promise<SendResult>
  sendTemplate(to: string, template: TemplateMessage): Promise<SendResult>
  /**
   * mensaje con opciones que se PULSAN (solo la API oficial de Meta: botones ≤ 3 o lista
   * 4–10, `contracts/menus/render.ts`). Sin este método la vía recibe el menú NUMERADO en texto
   * (`modules/messaging/menus/send.ts`): por QR los botones/listas no se muestran y las encuestas
   * no se usan (COPILOTO-REGLAS.md D1).
   */
  sendOptions?(to: string, msg: OptionsMessage, opts?: SendOptions): Promise<SendResult>
  /**
   * Indicador "escribiendo…" (no-op si el proveedor no lo soporta). `state: 'paused'` lo
   * apaga donde se puede (Evolution, Instagram/Messenger; Meta lo apaga solo) y `durationMs` es
   * cuánto dura un `composing` (Evolution responde al terminar ese tiempo).
   */
  sendPresence(to: string, opts?: PresenceOptions): Promise<void>
  /** Mensaje a un grupo (solo Evolution; el resto lanza `ProviderError` unsupported). */
  sendToGroup(groupId: string, text: string): Promise<SendResult>
  /** grupos del número conectado (solo Evolution). */
  listGroups?(): Promise<{ id: string; name: string }[]>
  downloadMedia(ref: MediaRef): Promise<{ data: Uint8Array; mimeType: string }>
  /** Conecta/verifica credenciales (Evolution: crea instancia + webhook y devuelve QR). */
  connect(opts?: { pairingPhone?: string }): Promise<ConnectState>
  status(): Promise<ConnectState>
  disconnect(): Promise<void>
  /**
   * (solo Evolution): reinicia la sesión SIN cerrarla (no pide QR). Lo usa la vigilancia de
   * recepción cuando la línea envía pero no recibe.
   */
  restart?(): Promise<void>
  /** Elimina los recursos externos (instancia de Evolution, suscripción de la app en Meta). */
  remove(): Promise<void>
  /** Nombre / `@usuario` del remitente (solo Instagram/Messenger; best-effort). */
  senderProfile?(userId: string): Promise<SenderProfile | null>
  /** ¿estos números tienen WhatsApp? (Evolution `/chat/whatsappNumbers`). */
  checkNumbers?(numbers: string[]): Promise<NumberCheck[]>
  /** perfil del contacto (Evolution `/chat/fetchProfile` + `/chat/fetchBusinessProfile`). */
  contactProfile?(to: string): Promise<ContactProfileInfo | null>
  /** bloquear o desbloquear en el proveedor (Evolution `updateBlockStatus`; Meta `block_users`). */
  setBlocked?(to: string, blocked: boolean): Promise<void>
  /**
   * participantes de un grupo (Evolution `/group/participants`). En 2.3.8 llegan solo con el
   * LID (`…@lid`), `username`, `name` e `imgUrl`, sin teléfono.
   */
  groupParticipants?(groupJid: string): Promise<GroupParticipant[]>
  /**
   * (opcionales: lo que la vía no permite no se implementa y la API responde 422 antes,
   * según `MESSAGING_CAPABILITIES` de contracts). `to` = dirección del chat (`replyTo`).
   */
  react?(to: string, target: ProviderMessageRef, emoji: string | null): Promise<void>
  editMessage?(to: string, target: ProviderMessageRef, text: string): Promise<void>
  deleteForEveryone?(to: string, target: ProviderMessageRef): Promise<void>
  markRead?(to: string, target: ProviderMessageRef): Promise<void>
  /**
   * suscribirse a la presencia del contacto («escribiendo…» llega por el webhook) SIN
   * mostrarle nada (Evolution: `/chat/sendPresence` con `paused`). Solo Evolution.
   */
  watchPresence?(to: string): Promise<void>
  /** (solo Evolution): rechazar toda llamada que entre a la línea (ajuste `rejectCall`). */
  setCallRejection?(reject: boolean): Promise<void>
}

/** opciones del indicador «escribiendo…». */
export interface PresenceOptions {
  /** Mensaje recibido al que se ata el indicador (Meta lo exige: lo marca como leído). */
  messageId?: string
  /** `composing` por defecto. */
  state?: 'composing' | 'paused'
  /** Duración de un `composing` en ms (Evolution; por defecto 5 s). */
  durationMs?: number
}

/** resultado de comprobar un número en el proveedor. */
export interface NumberCheck {
  /** Número consultado (dígitos o E.164, como se pidió). */
  number: string
  exists: boolean
  /** JID con el que WhatsApp lo conoce (`…@s.whatsapp.net` o `…@lid`). */
  jid: string | null
  /** Nombre de perfil (pushName) si el proveedor ya lo conoce. */
  name: string | null
}

/** lo que el proveedor sabe del perfil de un contacto (todo opcional: sin huecos). */
export interface GroupParticipant {
  /** JID del participante (`…@lid` o `…@s.whatsapp.net`). */
  id: string
  username: string | null
  name: string | null
  imgUrl: string | null
}

export interface ContactProfileInfo {
  name: string | null
  about: string | null
  pictureUrl: string | null
  isBusiness: boolean | null
  description: string | null
  email: string | null
  website: string | null
  /** nombre de usuario de WhatsApp (sin «@») si la vía lo entrega (Evolution propio). */
  username?: string | null
}

/** Nombre histórico: todos los proveedores (WhatsApp, Instagram, Messenger) cumplen esta interfaz. */
export type WhatsAppProvider = MessagingProvider

export type ProviderErrorCode =
  | 'not_configured'
  | 'unsupported'
  | 'invalid_credentials'
  | 'upstream'
  | 'invalid_recipient'
  /** Instagram/Messenger: fuera de la ventana de mensajería permitida (24 h / 7 días HUMAN_AGENT). */
  | 'outside_window'

export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly status = 0,
  ) {
    super(message)
    this.name = 'ProviderError'
  }

  get retryable(): boolean {
    return (
      this.code === 'upstream' && (this.status === 0 || this.status >= 500 || this.status === 429)
    )
  }
}
