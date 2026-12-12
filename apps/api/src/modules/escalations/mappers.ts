import type {
  Escalation,
  EscalationAttachment,
  EscalationCategory,
  EscalationDetail,
  EscalationHistoryEntry,
  EscalationListItem,
  EscalationOrigin,
  EscalationPriority,
  EscalationStatus,
} from '@inmobiliaria/contracts'
import { iso } from '../properties/mappers'
import type { AttachmentRow, detailRefs, EscalationListRow, EscalationRow } from './repo'

/* Fila de BD → contrato JSON (fechas ISO, enums tipados). */

export function toEscalation(r: EscalationRow): Escalation {
  return {
    id: r.id,
    tenantId: r.tenantId,
    ticketNumber: r.ticketNumber,
    leadId: r.leadId,
    conversationId: r.conversationId,
    propertyId: r.propertyId,
    providerId: r.providerId,
    reason: r.reason,
    reasonDetail: r.reasonDetail,
    problemCategory: r.problemCategory as EscalationCategory | null,
    priority: r.priority as EscalationPriority,
    status: r.status as EscalationStatus,
    origin: r.origin as EscalationOrigin,
    reporterName: r.reporterName,
    assignedTo: r.assignedTo,
    assignedAt: iso(r.assignedAt),
    resolvedAt: iso(r.resolvedAt),
    closedAt: iso(r.closedAt),
    resolutionNotes: r.resolutionNotes,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

export function toListItem(r: EscalationListRow): EscalationListItem {
  return {
    ...toEscalation(r),
    lead: r.lead,
    property: r.property,
    assignedUser: r.assignedUser,
    attachmentsCount: r.attachmentsCount,
  }
}

export function toAttachment(r: AttachmentRow): EscalationAttachment {
  return {
    id: r.id,
    escalationId: r.escalationId,
    fileUrl: r.fileUrl,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    uploadedBy: r.uploadedBy,
    createdAt: r.createdAt.toISOString(),
  }
}

/** El historial de v1 tenía otra forma (sin `action`): se normaliza al leer. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toHistory(raw: unknown, avatars?: Map<string, string | null>): EscalationHistoryEntry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
    .map((e) => ({
      ...(e as EscalationHistoryEntry),
      at: typeof e.at === 'string' ? e.at : new Date(0).toISOString(),
      action: (typeof e.action === 'string'
        ? e.action
        : 'note') as EscalationHistoryEntry['action'],
      // `by` debe ser el UUID del usuario o null (sistema/bot). Entradas antiguas o de otros
      // productores con texto ('system', 'bot') se normalizan para no romper el contrato.
      by: typeof e.by === 'string' && UUID_RE.test(e.by) ? e.by : null,
      by_avatar_url: (typeof e.by === 'string' && avatars?.get(e.by)) || null,
      by_name:
        typeof e.by_name === 'string'
          ? e.by_name
          : typeof e.by === 'string' && !UUID_RE.test(e.by)
            ? e.by === 'bot'
              ? 'Empleado IA'
              : 'Sistema'
            : null,
    }))
}

export function toDetail(
  r: EscalationListRow,
  refs: Awaited<ReturnType<typeof detailRefs>>,
): EscalationDetail {
  return {
    ...toListItem(r),
    lead: refs.lead
      ? {
          id: refs.lead.id,
          name: refs.lead.name,
          phone: refs.lead.phone,
          avatarUrl: r.lead?.avatarUrl ?? null,
          email: refs.lead.email,
          preferences: (refs.lead.preferences ?? {}) as Record<string, unknown>,
        }
      : null,
    provider: refs.provider,
    conversation: refs.conversation,
    attachments: refs.attachments.map(toAttachment),
    history: toHistory(r.history, refs.actorAvatars),
    recentMessages: refs.recentMessages.map((m) => ({
      id: m.id,
      role: m.role as 'user' | 'assistant' | 'system',
      content: m.content,
      createdAt: m.createdAt.toISOString(),
    })),
  }
}
