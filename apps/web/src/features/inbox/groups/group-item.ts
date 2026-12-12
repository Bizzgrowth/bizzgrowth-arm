import type { InboxItem } from '@inmobiliaria/contracts'
import { groupTitle } from './group-avatar'

/*
 * El hilo y el compositor de la Bandeja trabajan con una `InboxItem`. Un GRUPO no es un
 * cliente: esta es su forma mínima para reutilizarlos tal cual (mismo hilo, mismo compositor),
 * sin lead (el `lead.id` es la conversación y nunca se usa para pedir un lead), sin ventana de 24 h
 * (es un chat del equipo) y sin vía de cliente: lo que se permite lo decide `GROUP_FEATURES`
 * (`InboxThreadProvider group`).
 */
export function groupAsItem(conversationId: string, name: string | null): InboxItem {
  return {
    conversationId,
    lead: {
      id: conversationId,
      name: groupTitle(name),
      phone: null,
      channelHandle: null,
      channel: 'whatsapp',
      assignedTo: null,
      isContact: false,
      avatarUrl: null,
    },
    lastMessage: null,
    unread: false,
    botPaused: false,
    botPausedReason: null,
    escalated: false,
    takenBy: null,
    window: { state: 'open', closesAt: null, action: 'reply', reopenSentAt: null },
    status: 'active',
    route: null,
    pinned: false,
    archived: false,
    blocked: false,
    labels: [],
    startedByAdvisor: false,
    spam: null,
  }
}
