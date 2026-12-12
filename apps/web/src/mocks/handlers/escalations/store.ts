import type {
  EscalationCategory,
  EscalationDetail,
  EscalationHistoryEntry,
  EscalationListItem,
  EscalationPriority,
} from '@inmobiliaria/contracts'
import { mockLeadAvatarUrl } from '../inbox-avatars'
import { apiError, MOCK_TENANT_ID, MOCK_USER_IDS, mockSessionUser, uuid } from '../shared-b'
import { findMockUser, userRef } from '../users'
import { leads, type MockEscalation, make, properties } from './factory'

export const store: MockEscalation[] = [
  make({
    leadIdx: 0,
    propertyIdx: 0,
    reason: 'Fuga de agua en el baño principal',
    reasonDetail:
      'La inquilina reporta que el sifón del lavamanos gotea desde anoche y el agua está llegando al pasillo.',
    category: 'plomeria',
    priority: 'critical',
    status: 'open',
    minutesAgo: 9,
    attachments: ['photo-1584622650111-993a426fbf0a', 'photo-1620626011761-996317b8d101'],
  }),
  make({
    leadIdx: 1,
    propertyIdx: 1,
    reason: 'negotiation',
    reasonDetail: 'Quiere ofertar $780.000.000 por la casa y pide hablar con un asesor.',
    priority: 'high',
    status: 'open',
    minutesAgo: 42,
  }),
  make({
    leadIdx: 3,
    propertyIdx: null,
    reason: 'complex_question',
    reasonDetail: '¿Aceptan leasing habitacional con Bancolombia y subsidio de vivienda?',
    priority: 'normal',
    status: 'open',
    minutesAgo: 130,
  }),
  make({
    leadIdx: 2,
    propertyIdx: 2,
    reason: 'No funciona la chapa de la puerta principal',
    reasonDetail: 'El cliente no puede entrar al apartaestudio, la llave gira en vacío.',
    category: 'cerrajeria',
    priority: 'high',
    status: 'in_progress',
    assignedTo: MOCK_USER_IDS.agent,
    minutesAgo: 75,
  }),
  make({
    leadIdx: 4,
    propertyIdx: 1,
    reason: 'closing',
    reasonDetail: 'Lista para firmar promesa de compraventa, pide la minuta.',
    priority: 'normal',
    status: 'in_progress',
    assignedTo: MOCK_USER_IDS.admin,
    minutesAgo: 300,
  }),
  make({
    leadIdx: 5,
    propertyIdx: 3,
    reason: 'Corto circuito en el local',
    reasonDetail: 'Se fue la luz en la mitad del local; huele a quemado en el tablero.',
    category: 'electricidad',
    priority: 'critical',
    status: 'in_progress',
    assignedTo: MOCK_USER_IDS.agent,
    minutesAgo: 190,
    attachments: ['photo-1621905251189-08b45d6a269e'],
  }),
  make({
    leadIdx: 0,
    propertyIdx: 0,
    reason: 'Plaga de cucarachas en la cocina',
    category: 'fumigacion',
    priority: 'normal',
    status: 'resolved',
    assignedTo: MOCK_USER_IDS.agent,
    minutesAgo: 60 * 30,
    resolutionNotes: 'Se programó fumigación con Fumigaciones del Valle; aplicada el sábado.',
  }),
  make({
    leadIdx: 3,
    propertyIdx: null,
    reason: 'complaint',
    reasonDetail: 'Se queja de que nadie le respondió la semana pasada.',
    priority: 'high',
    status: 'resolved',
    assignedTo: MOCK_USER_IDS.admin,
    minutesAgo: 60 * 50,
    resolutionNotes: 'Se llamó al cliente, se ofreció disculpa y se agendó visita.',
  }),
  make({
    leadIdx: 2,
    propertyIdx: 2,
    reason: 'La nevera dejó de enfriar',
    category: 'electrodomesticos',
    priority: 'normal',
    status: 'closed',
    assignedTo: MOCK_USER_IDS.agent,
    minutesAgo: 60 * 24 * 6,
    resolutionNotes: 'Técnico de Haceb cambió el termostato.',
  }),
  make({
    leadIdx: 5,
    propertyIdx: 3,
    reason: 'Grieta en la pared del mezanine',
    category: 'estructura',
    priority: 'high',
    status: 'closed',
    assignedTo: MOCK_USER_IDS.admin,
    minutesAgo: 60 * 24 * 12,
    resolutionNotes: 'Ingeniero revisó: grieta superficial, se resanó y pintó.',
  }),
]

export const PRIORITY_ORDER: Record<EscalationPriority, number> = {
  normal: 0,
  high: 1,
  critical: 2,
}

export const ticket = (n: number) => `ESC-${String(n).padStart(5, '0')}`

export function toListItem(e: MockEscalation): EscalationListItem {
  const lead = leads.find((l) => l.id === e.leadId) ?? null
  const property = properties.find((p) => p.id === e.propertyId) ?? null
  return {
    id: e.id,
    tenantId: MOCK_TENANT_ID,
    ticketNumber: ticket(e.ticket),
    leadId: e.leadId,
    conversationId: e.conversationId,
    propertyId: e.propertyId,
    providerId: null,
    reason: e.reason,
    reasonDetail: e.reasonDetail,
    problemCategory: e.problemCategory,
    priority: e.priority,
    status: e.status,
    origin: e.origin,
    reporterName: e.reporterName,
    assignedTo: e.assignedTo,
    assignedAt: e.assignedAt,
    resolvedAt: e.resolvedAt,
    closedAt: e.closedAt,
    resolutionNotes: e.resolutionNotes,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    lead: lead
      ? { id: lead.id, name: lead.name, phone: lead.phone, avatarUrl: mockLeadAvatarUrl(lead.id) }
      : null,
    property,
    assignedUser: userRef(e.assignedTo),
    attachmentsCount: e.attachments.length,
  }
}

export function toDetail(e: MockEscalation): EscalationDetail {
  const lead = leads.find((l) => l.id === e.leadId) ?? null
  return {
    ...toListItem(e),
    recentMessages: [],
    lead: lead
      ? {
          id: lead.id,
          name: lead.name,
          phone: lead.phone,
          avatarUrl: mockLeadAvatarUrl(lead.id),
          email: lead.email,
          preferences: lead.preferences,
        }
      : null,
    provider:
      e.problemCategory && e.problemCategory !== 'otro'
        ? { id: uuid(), name: 'Mantenimientos Antioquia SAS', phone: '+573104440011' }
        : null,
    conversation: e.conversationId
      ? {
          id: e.conversationId,
          status: e.botPaused ? 'escalated' : 'active',
          botPaused: e.botPaused,
        }
      : null,
    attachments: e.attachments,
    history: e.history.map((h) => ({
      ...h,
      by_avatar_url: findMockUser(h.by)?.avatarUrl ?? null,
    })),
  }
}

/** Resumen para el mock del dashboard. */
export function escalationCounts() {
  return {
    open: store.filter((e) => e.status === 'open').length,
    inProgress: store.filter((e) => e.status === 'in_progress').length,
    critical: store.filter(
      (e) => e.priority === 'critical' && (e.status === 'open' || e.status === 'in_progress'),
    ).length,
  }
}
export const recentEscalations = () =>
  [...store]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 4)
    .map(toListItem)

export function find(id: string) {
  return store.find((e) => e.id === id)
}

export function actor() {
  const u = mockSessionUser()
  return { id: u?.id ?? MOCK_USER_IDS.admin, name: u?.name ?? 'Laura Restrepo' }
}

export function push(
  e: MockEscalation,
  entry: Omit<EscalationHistoryEntry, 'at' | 'by' | 'by_name'>,
) {
  const a = actor()
  const at = new Date().toISOString()
  e.history.push({ at, by: a.id, by_name: a.name, ...entry })
  e.updatedAt = at
}

export const invalidState = (msg: string) => apiError(409, 'INVALID_STATE', msg)

// --- Tiempo real -------------------------------------------------------------------------

const NEW_CASES: {
  reason: string
  detail: string
  category: EscalationCategory | null
  priority: EscalationPriority
}[] = [
  {
    reason: 'Humedad en el techo de la habitación',
    detail: 'Después de la lluvia apareció una mancha grande en el techo.',
    category: 'estructura',
    priority: 'high',
  },
  {
    reason: 'user_request',
    detail: 'El cliente pide hablar con una persona antes de agendar la visita.',
    category: null,
    priority: 'normal',
  },
  {
    reason: 'Sin agua caliente',
    detail: 'El calentador no prende desde esta mañana.',
    category: 'plomeria',
    priority: 'critical',
  },
  {
    reason: 'frustration',
    detail: 'El cliente escribió varias veces molesto por la demora en la respuesta.',
    category: null,
    priority: 'high',
  },
]
let nextCase = 0

export function createLiveEscalation(): MockEscalation {
  const c = NEW_CASES[nextCase % NEW_CASES.length] ?? NEW_CASES[0]
  if (!c) throw new Error('sin casos')
  nextCase += 1
  const e = make({
    leadIdx: nextCase % leads.length,
    propertyIdx: nextCase % properties.length,
    reason: c.reason,
    reasonDetail: c.detail,
    category: c.category,
    priority: c.priority,
    status: 'open',
    minutesAgo: 0,
  })
  store.unshift(e)
  return e
}
