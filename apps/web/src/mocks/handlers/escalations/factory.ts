import type {
  EscalationAttachment,
  EscalationCategory,
  EscalationHistoryEntry,
  EscalationPriority,
  EscalationStatus,
  Message,
} from '@inmobiliaria/contracts'
import { demoImage, MOCK_USER_IDS, minutesAgo, uuid } from '../shared-b'
import { findMockUser } from '../users'

interface MockLead {
  id: string
  name: string
  phone: string
  email: string | null
  preferences: Record<string, unknown>
}
interface MockProperty {
  id: string
  title: string
  address: string
  propertyCode: string
}

export const leads: MockLead[] = [
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000001',
    name: 'Juliana Pérez',
    phone: '+573001234567',
    email: 'juliana.perez@ejemplo.com',
    preferences: { operation_type: 'arriendo', zone: 'Laureles', bedrooms: 2, budget_max: 2800000 },
  },
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000002',
    name: 'Andrés Felipe Mejía',
    phone: '+573148765432',
    email: null,
    preferences: { operation_type: 'venta', city: 'Envigado', urgency: 'high' },
  },
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000003',
    name: 'María Camila Rojas',
    phone: '+573205558899',
    email: 'mcamila.rojas@ejemplo.com',
    preferences: { operation_type: 'arriendo', zone: 'El Poblado' },
  },
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000004',
    name: 'Santiago Vélez',
    phone: '+573117773344',
    email: null,
    preferences: {},
  },
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000005',
    name: 'Daniela Arango',
    phone: '+573016662211',
    email: 'dani.arango@ejemplo.com',
    preferences: { operation_type: 'venta', property_type: 'casa', city: 'Rionegro' },
  },
  {
    id: 'a1d4e7f0-1111-4a2b-8c3d-000000000006',
    name: 'Jorge Iván Restrepo',
    phone: '+573187001122',
    email: null,
    preferences: { zone: 'Sabaneta' },
  },
]

export const properties: MockProperty[] = [
  {
    id: 'b2e5f8a1-2222-4b3c-9d4e-000000000001',
    title: 'Apartamento en Laureles con balcón',
    address: 'Cra. 76 #33-20, Laureles, Medellín',
    propertyCode: 'PROP-00012',
  },
  {
    id: 'b2e5f8a1-2222-4b3c-9d4e-000000000002',
    title: 'Casa campestre en Llanogrande',
    address: 'Vereda Llanogrande, Rionegro',
    propertyCode: 'PROP-00007',
  },
  {
    id: 'b2e5f8a1-2222-4b3c-9d4e-000000000003',
    title: 'Apartaestudio amoblado en El Poblado',
    address: 'Cl. 10 #43D-15, El Poblado, Medellín',
    propertyCode: 'PROP-00021',
  },
  {
    id: 'b2e5f8a1-2222-4b3c-9d4e-000000000004',
    title: 'Local comercial en Sabaneta',
    address: 'Cl. 75 Sur #45-30, Sabaneta',
    propertyCode: 'PROP-00015',
  },
]

export interface MockEscalation {
  id: string
  ticket: number
  leadId: string | null
  propertyId: string | null
  conversationId: string | null
  botPaused: boolean
  reason: string
  reasonDetail: string | null
  problemCategory: EscalationCategory | null
  priority: EscalationPriority
  status: EscalationStatus
  origin: 'manual' | 'automatic'
  reporterName: string | null
  assignedTo: string | null
  assignedAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  resolutionNotes: string | null
  createdAt: string
  updatedAt: string
  attachments: EscalationAttachment[]
  history: EscalationHistoryEntry[]
}

let counter = 0
export const conversations = new Map<string, Message[]>()

function conversationFor(leadName: string, reason: string, at: string): string {
  const id = uuid()
  const base = new Date(at).getTime()
  const t = (min: number) => new Date(base - min * 60_000).toISOString()
  const msgs: [Message['role'], string, number][] = [
    ['user', `Hola, buenas. Soy ${leadName.split(' ')[0]}.`, 14],
    ['assistant', '¡Hola! Bienvenido a Inmobiliaria Demo. ¿En qué te puedo ayudar hoy?', 13],
    ['user', reason, 11],
    [
      'assistant',
      'Entiendo, gracias por contarnos. Déjame revisar la información del inmueble.',
      10,
    ],
    ['user', '¿Me pueden ayudar pronto por favor? Es urgente.', 4],
    [
      'assistant',
      'Claro que sí. Ya le pasé tu caso a una persona de nuestro equipo, te escribirá en breve.',
      2,
    ],
  ]
  conversations.set(
    id,
    msgs.map(([role, content, ago]) => ({
      id: uuid(),
      conversationId: id,
      role,
      content,
      whatsappMessageId: null,
      tokensUsed: role === 'assistant' ? 180 : 0,
      createdAt: t(ago),
    })),
  )
  return id
}

export function make(input: {
  leadIdx: number | null
  propertyIdx: number | null
  reason: string
  reasonDetail?: string
  category?: EscalationCategory | null
  priority: EscalationPriority
  status: EscalationStatus
  origin?: 'manual' | 'automatic'
  assignedTo?: string | null
  minutesAgo: number
  attachments?: string[]
  resolutionNotes?: string
}): MockEscalation {
  counter += 1
  const createdAt = minutesAgo(input.minutesAgo)
  const lead = input.leadIdx === null ? null : leads[input.leadIdx]
  // Ids deterministas: los enlaces a un detalle sobreviven a una recarga.
  const id = `e5a8c1d4-4444-4d5e-8f60-${String(counter).padStart(12, '0')}`
  const origin = input.origin ?? 'automatic'
  const assignedTo = input.assignedTo ?? null
  const history: EscalationHistoryEntry[] = [
    {
      at: createdAt,
      action: 'created',
      by: origin === 'automatic' ? null : MOCK_USER_IDS.agent,
      by_name: origin === 'automatic' ? 'Empleado IA' : 'Carlos Gómez',
      to_status: 'open',
    },
  ]
  const assignedAt =
    assignedTo && input.status !== 'open'
      ? new Date(new Date(createdAt).getTime() + 6 * 60_000).toISOString()
      : null
  if (assignedAt && assignedTo) {
    history.push({
      at: assignedAt,
      action: 'assigned',
      by: assignedTo,
      by_name: findMockUser(assignedTo)?.fullName ?? null,
      from_status: 'open',
      to_status: 'in_progress',
    })
  }
  const resolvedAt =
    input.status === 'resolved' || input.status === 'closed'
      ? new Date(new Date(createdAt).getTime() + 90 * 60_000).toISOString()
      : null
  if (resolvedAt) {
    history.push({
      at: resolvedAt,
      action: 'resolved',
      by: assignedTo,
      by_name: findMockUser(assignedTo)?.fullName ?? null,
      from_status: 'in_progress',
      to_status: 'resolved',
      note: input.resolutionNotes ?? null,
    })
  }
  const closedAt =
    input.status === 'closed'
      ? new Date(new Date(createdAt).getTime() + 26 * 3600_000).toISOString()
      : null
  if (closedAt) {
    history.push({
      at: closedAt,
      action: 'closed',
      by: MOCK_USER_IDS.admin,
      by_name: 'Laura Restrepo',
      from_status: 'resolved',
      to_status: 'closed',
      note: 'Cliente confirmó satisfacción.',
    })
  }
  return {
    id,
    ticket: counter,
    leadId: lead?.id ?? null,
    propertyId: input.propertyIdx === null ? null : (properties[input.propertyIdx]?.id ?? null),
    conversationId: lead
      ? conversationFor(lead.name, input.reasonDetail ?? input.reason, createdAt)
      : null,
    botPaused: input.status === 'open' || input.status === 'in_progress',
    reason: input.reason,
    reasonDetail: input.reasonDetail ?? null,
    problemCategory: input.category ?? null,
    priority: input.priority,
    status: input.status,
    origin,
    reporterName: lead?.name ?? null,
    assignedTo,
    assignedAt,
    resolvedAt,
    closedAt,
    resolutionNotes: input.resolutionNotes ?? null,
    createdAt,
    updatedAt: closedAt ?? resolvedAt ?? assignedAt ?? createdAt,
    attachments: (input.attachments ?? []).map((photo, i) => ({
      id: uuid(),
      escalationId: id,
      fileUrl: demoImage(photo, 900),
      mimeType: 'image/jpeg',
      sizeBytes: 420_000 + i * 87_000,
      uploadedBy: null,
      createdAt,
    })),
    history,
  }
}
