import {
  CHANNEL_TYPES,
  type ChannelType,
  CONVERSATION_STATUSES,
  type InboxItem,
  MESSAGE_ROLES,
  redactContactText,
  type UserRole,
  WHATSAPP_PROVIDERS,
  type WhatsappProvider,
} from '@inmobiliaria/contracts'
import { conversationWindow } from '../messaging/conversation-window'
import { inboxSpamOf } from '../messaging/spam/state'
import { avatarPath } from './avatar-url'
import type { InboxRow } from './repo'

/*
 * Fila de la bandeja → `InboxItem` (contracts/inbox.ts). El teléfono y el @usuario salen tal cual:
 * la API los redacta por NOMBRE de campo según el rol (FIELD_POLICY, como en leads). La vista
 * previa es texto libre: para solo lectura se enmascaran aquí los teléfonos y correos que traiga.
 */

export interface MapContext {
  role: UserRole
  now: Date
  /** Bandeja predeterminada (conversaciones cuyo último entrante no trae vía: historial). */
  fallback: { numberId: string; provider: string | null } | null
}

const isProvider = (p: string | null | undefined): p is WhatsappProvider =>
  !!p && (WHATSAPP_PROVIDERS as readonly string[]).includes(p)

const oneOf = <T extends string>(list: readonly T[], v: string, dflt: T): T =>
  (list as readonly string[]).includes(v) ? (v as T) : dflt

export function toInboxItem(row: InboxRow, ctx: MapContext): InboxItem {
  const c = row.c
  const channel = oneOf<ChannelType>(CHANNEL_TYPES, row.leadChannel, 'whatsapp')
  const whatsapp = channel === 'whatsapp'
  const numberId = whatsapp ? (row.numberId ?? ctx.fallback?.numberId ?? null) : null
  const sendingProvider = row.numberId ? row.activeProvider : (ctx.fallback?.provider ?? null)
  const window = conversationWindow(
    {
      channel,
      provider: sendingProvider,
      lastInboundAt: c.lastInboundAt,
      lastInboundProvider: c.lastInboundProvider,
      reopenSentAt: c.reopenSentAt,
      humanStarted: c.openedBy !== null,
    },
    ctx.now,
  )
  const routeProvider = row.inboundProvider ?? sendingProvider
  const preview = c.lastMessagePreview ?? ''
  return {
    conversationId: c.id,
    lead: {
      id: c.leadId,
      name: row.leadName,
      phone: row.leadPhone,
      channelHandle: row.leadChannelHandle,
      channel,
      assignedTo: row.leadAssignedTo,
      isContact: row.leadIsContact === true,
      // la API la anula para quien ve los contactos enmascarados (FIELD_POLICY).
      avatarUrl: row.avatarVersion ? avatarPath(c.id, 'thumb', row.avatarVersion) : null,
    },
    lastMessage: c.lastMessageAt
      ? {
          preview: ctx.role === 'read_only' ? redactContactText(preview) : preview,
          role: oneOf(MESSAGE_ROLES, c.lastMessageRole ?? 'user', 'user'),
          at: c.lastMessageAt.toISOString(),
          deliveryStatus: row.lastDelivery,
        }
      : null,
    unread: row.unread === true,
    botPaused: c.botPaused,
    botPausedReason: c.botPausedReason,
    escalated: c.status === 'escalated',
    takenBy: c.takenBy ? { id: c.takenBy, name: row.takenByName ?? 'Otra persona' } : null,
    window: {
      state: window.state,
      closesAt: window.closesAt?.toISOString() ?? null,
      action: window.action,
      reopenSentAt: c.reopenSentAt?.toISOString() ?? null,
    },
    status: oneOf(CONVERSATION_STATUSES, c.status, 'active'),
    route: numberId && isProvider(routeProvider) ? { numberId, provider: routeProvider } : null,
    pinned: row.pinned === true,
    archived: row.archived === true,
    blocked: row.blocked === true,
    labels: row.labels ?? [],
    startedByAdvisor: c.openedBy !== null,
    // motivo de la marca de spam (Bandeja › «Spam» y «No es spam»).
    spam: inboxSpamOf(c),
  }
}
