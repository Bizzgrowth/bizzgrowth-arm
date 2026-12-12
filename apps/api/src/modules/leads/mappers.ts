import {
  type Conversation,
  type ConversationStatus,
  type Lead,
  type LeadChannel,
  type LeadListItem,
  type LeadNameSource,
  type LeadPreferences,
  type LeadPropertyView,
  type LeadSource,
  type LeadStatus,
  type LeadVerificationSignal,
  leadPreferencesSchema,
  MESSAGE_DELIVERY_STATUSES,
  type Message,
  type MessageRole,
  messageAuthorOf,
  type OperationType,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import { toDataRequestBadge } from '../data-rights/requests-sql'
import { leadAvatarPath } from '../inbox/avatar-url'
import { richFieldsOf } from '../messaging/rich-message'
import { toHandledBy, toStatusChange } from './activity-sql'
import type { ConversationItemRow, LeadItemRow, LeadRow, MessageRow, propertyViews } from './repo'
import { toCloseSuggestion } from './review-sql'

/** `leads.preferences` guardado → contrato (claves inválidas se descartan una a una). */
export function readPreferences(raw: unknown): LeadPreferences {
  const full = leadPreferencesSchema.safeParse(raw)
  if (full.success) return full.data
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, field] of Object.entries(leadPreferencesSchema.shape)) {
    const r = field.safeParse((raw as Record<string, unknown>)[k])
    if (r.success && r.data !== undefined) out[k] = r.data
  }
  return out as LeadPreferences
}

export function toLead(r: LeadRow): Lead {
  return {
    id: r.id,
    tenantId: r.tenantId,
    phone: r.phone,
    phoneHidden: r.channel === 'whatsapp' && !r.phone && Boolean(r.whatsappLid || r.whatsappBsuid),
    channel: (r.channel as LeadChannel | null) ?? 'whatsapp',
    channelHandle: r.channelHandle ?? null,
    name: r.name,
    nameSource: (r.nameSource as LeadNameSource | null) ?? null,
    profileName: r.profileName ?? null,
    email: r.email,
    status: r.status as LeadStatus,
    score: r.score,
    preferences: readPreferences(r.preferences),
    assignedTo: r.assignedTo,
    source: r.source as LeadSource,
    tags: r.tags,
    notes: r.notes,
    lastContactAt: r.lastContactAt?.toISOString() ?? null,
    conversationSummary: r.conversationSummary,
    overPlan: r.overPlan,
    verified: r.verifiedAt !== null,
    verifiedAt: r.verifiedAt?.toISOString() ?? null,
    verifiedVia: (r.verifiedVia as LeadVerificationSignal | null) ?? null,
    isContact: r.leadSince === null,
    leadSince: r.leadSince?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

/**
 * `noShowAlertAfter`: `no_show_alert_after` del nodo Recordatorios publicado.
 * `seesPhoto`: quien consulta ve la foto del contacto (`contactPhotoVisible`); por defecto
 * no (falla cerrado: solo lectura y API keys nunca reciben `avatarUrl`).
 */
export const toListItem = (
  r: LeadItemRow,
  noShowAlertAfter = 2,
  seesPhoto = false,
): LeadListItem => ({
  ...toLead(r),
  assignedUser: r.assignedUser,
  botPaused: r.botPaused,
  hasCriticalEscalation: r.hasCriticalEscalation,
  closeSuggestion: toCloseSuggestion(r.closeSuggestion),
  dataRequest: toDataRequestBadge(r.dataRequest),
  noShowCount: r.noShowCount,
  noShowAlert: r.noShowCount >= noShowAlertAfter,
  avatarUrl: seesPhoto && r.avatarVersion ? leadAvatarPath(r.id, 'thumb', r.avatarVersion) : null,
  handledBy: toHandledBy(r.handledBy),
  statusChange: toStatusChange(r),
})

export const toConversation = (r: ConversationItemRow): Conversation => ({
  id: r.id,
  tenantId: r.tenantId,
  leadId: r.leadId,
  status: r.status as ConversationStatus,
  botPaused: r.botPaused,
  botPausedAt: r.botPausedAt?.toISOString() ?? null,
  botPausedReason: r.botPausedReason,
  startedAt: r.startedAt.toISOString(),
  endedAt: r.endedAt?.toISOString() ?? null,
  lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
  messageCount: r.messageCount,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
})

const DELIVERY = new Set<string>(MESSAGE_DELIVERY_STATUSES)

export const toMessage = (m: MessageRow): Message => ({
  id: m.id,
  conversationId: m.conversationId,
  role: m.role as MessageRole,
  content: m.content,
  whatsappMessageId: m.whatsappMessageId,
  tokensUsed: m.tokensUsed,
  createdAt: m.createdAt.toISOString(),
  author: messageAuthorOf(m.role, m.senderUserId, m.humanViaProvider),
  senderUserId: m.senderUserId,
  humanViaProvider: m.humanViaProvider,
  deliveryStatus:
    m.deliveryStatus && DELIVERY.has(m.deliveryStatus)
      ? (m.deliveryStatus as NonNullable<Message['deliveryStatus']>)
      : null,
  mediaUrl: m.mediaUrl,
  mediaType: m.mediaType,
  // tipo, multimedia web, ubicación, contactos, enlace, reacciones y estados.
  ...richFieldsOf(m),
})

type ViewRow = Awaited<ReturnType<typeof propertyViews>>[number]

export const toPropertyView = ({ v, p }: ViewRow): LeadPropertyView => ({
  id: v.id,
  leadId: v.leadId,
  propertyId: v.propertyId,
  viewedAt: v.viewedAt.toISOString(),
  source: v.source,
  notes: v.notes,
  property: {
    id: p.id,
    title: p.title,
    address: p.address,
    price: Number(p.price),
    rentPrice: p.rentPrice === null ? null : Number(p.rentPrice),
    images: p.images,
    operationType: p.operationType as OperationType,
    status: p.status as PropertyStatus,
  },
})
