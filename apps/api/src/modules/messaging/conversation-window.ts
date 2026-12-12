import {
  type ChannelType,
  CONVERSATION_WINDOW_CLOSING_HOURS,
  type ConversationWindowAction,
  type ConversationWindowState,
  META_HUMAN_AGENT_WINDOW_HOURS,
  META_STANDARD_WINDOW_HOURS,
  type MessagingProvider,
} from '@inmobiliaria/contracts'
import { messagingWindow } from './channel-window'

/*
 * Ventana de la RESPUESTA HUMANA (CANALES-Y-BANDEJA.md §6.4). Regla única que usan la API
 * (validar antes de guardar: 409 WINDOW_CLOSED), la bandeja (estado visible) y el worker (validar
 * antes de enviar). Cuenta desde el último mensaje del CLIENTE (`conversations.last_inbound_at`).
 *
 * | Vía que envía         | < 24 h         | Fuera de 24 h                                          |
 * |-----------------------|----------------|--------------------------------------------------------|
 * | Meta Cloud / Twilio   | texto libre    | solo `retomar_conversacion` (una vez hasta que responda)|
 * | Evolution (QR)        | texto libre    | UN mensaje (anti-spam) y nada hasta que responda    |
 * | Instagram / Messenger | texto libre    | 24 h–7 días: HUMAN_AGENT; > 7 días cerrada             |
 *
 * Meta solo cuenta los entrantes recibidos por Cloud API: si el último llegó por QR y ahora envía
 * Meta, la ventana de Meta está cerrada (§5.3). Un cliente que nunca escribió por QR no recibe un
 * primer mensaje por QR (§7, "primer contacto"); por Meta solo con la plantilla.
 */

const HOUR = 3600_000

export interface WindowInput {
  channel: ChannelType | string
  /** Proveedor de la vía que ENVIARÍA (la activa del número); null = sin vía conectada. */
  provider: MessagingProvider | string | null
  lastInboundAt: Date | null
  /** Proveedor por el que llegó el último entrante (null en lo histórico). */
  lastInboundProvider: string | null
  reopenSentAt: Date | null
  /**
   * chat nuevo abierto por un asesor (`conversations.opened_by`). Mientras el cliente no
   * escriba: por QR se puede escribir (con el tope `unansweredMax` del anti-spam, que valida la
   * API); por Meta/Twilio solo la plantilla, que ya salió al abrirlo (`reopenSentAt`).
   */
  humanStarted?: boolean
}

export interface ConversationWindow {
  state: ConversationWindowState
  closesAt: Date | null
  action: ConversationWindowAction
}

function timed(lastInboundAt: Date, hours: number, now: Date) {
  const closesAt = new Date(lastInboundAt.getTime() + hours * HOUR)
  const left = closesAt.getTime() - now.getTime()
  if (left <= 0) return null
  const state: ConversationWindowState =
    left <= CONVERSATION_WINDOW_CLOSING_HOURS * HOUR ? 'closing' : 'open'
  return { state, closesAt }
}

export function conversationWindow(w: WindowInput, now: Date): ConversationWindow {
  if (w.channel === 'instagram' || w.channel === 'messenger') {
    const state = messagingWindow(w.lastInboundAt, now)
    if (!w.lastInboundAt || state === 'closed') {
      return { state: 'closed', closesAt: null, action: 'wait' }
    }
    if (state === 'open') {
      return {
        state: 'open',
        closesAt: new Date(w.lastInboundAt.getTime() + META_STANDARD_WINDOW_HOURS * HOUR),
        action: 'reply',
      }
    }
    // 24 h – 7 días: solo una persona (HUMAN_AGENT).
    return {
      state: 'closing',
      closesAt: new Date(w.lastInboundAt.getTime() + META_HUMAN_AGENT_WINDOW_HOURS * HOUR),
      action: 'reply',
    }
  }
  const official = w.provider === 'meta' || w.provider === 'twilio'
  // Meta no ve los entrantes que llegaron por QR (coexistencia/cambio de vía).
  const counted =
    w.provider === 'meta' && w.lastInboundProvider && w.lastInboundProvider !== 'meta'
      ? null
      : w.lastInboundAt
  const open = counted ? timed(counted, META_STANDARD_WINDOW_HOURS, now) : null
  if (open) return { ...open, action: 'reply' }
  if (w.humanStarted && !w.lastInboundAt && !official) {
    return { state: 'open', closesAt: null, action: 'reply' }
  }
  if (w.reopenSentAt) return { state: 'closed', closesAt: null, action: 'wait' }
  if (official) return { state: 'closed', closesAt: null, action: 'reopen_template' }
  // QR: nunca el primer mensaje a quien no escribió.
  return {
    state: 'closed',
    closesAt: null,
    action: w.lastInboundAt ? 'reopen_text' : 'wait',
  }
}

/** Texto en español para el 409 WINDOW_CLOSED (lo ve el asesor). */
export function windowClosedMessage(action: ConversationWindowAction, channel: string): string {
  if (action === 'reopen_template') {
    return 'Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp solo permite la plantilla de reapertura.'
  }
  if (channel === 'instagram' || channel === 'messenger') {
    return 'Pasaron más de 7 días desde el último mensaje del cliente: hay que esperar a que vuelva a escribir.'
  }
  return 'Ya se envió el mensaje de reapertura (o el cliente nunca escribió por este número): espera a que el cliente responda.'
}
