import type {
  Conversation,
  LeadChannel,
  LeadPreferences,
  LeadSource,
  LeadStatus,
  Message,
} from '@inmobiliaria/contracts'
import { DAY, HOUR, iso, mockId, now, TENANT_ID } from './core'
import { properties } from './properties'
import { team } from './team'

// ---------------------------------------------------------------------------
// Leads, conversaciones y vistas
// ---------------------------------------------------------------------------

export interface LeadRow {
  id: string
  tenantId: string
  phone: string | null
  channel: LeadChannel
  channelHandle: string | null
  name: string | null
  email: string | null
  status: LeadStatus
  score: number
  preferences: LeadPreferences
  assignedTo: string | null
  source: LeadSource
  tags: string[]
  notes: string | null
  lastContactAt: string | null
  conversationSummary: string | null
  createdAt: string
  updatedAt: string
  hasCriticalEscalation: boolean
}

let leadSeq = 0
function lead(
  name: string | null,
  phone: string | null,
  status: LeadStatus,
  source: LeadSource,
  advisorIdx: number | null,
  preferences: LeadPreferences,
  extra: Partial<LeadRow> = {},
): LeadRow {
  leadSeq += 1
  const created = -(leadSeq * 1.7 + 0.5) * DAY
  return {
    id: mockId(),
    tenantId: TENANT_ID,
    phone,
    channel: 'whatsapp',
    channelHandle: null,
    name,
    email: null,
    status,
    score: Math.min(100, 20 + ((leadSeq * 17) % 75)),
    preferences,
    assignedTo: advisorIdx === null ? null : (team[advisorIdx]?.id ?? null),
    source,
    tags: [],
    notes: null,
    lastContactAt: iso(-(leadSeq % 9) * 5 * HOUR - 20 * 60_000),
    conversationSummary: null,
    createdAt: iso(created),
    updatedAt: iso(created / 3),
    hasCriticalEscalation: false,
    ...extra,
  }
}

export const leads: LeadRow[] = [
  lead(
    'Daniela Cárdenas',
    '+573015550101',
    'new',
    'whatsapp',
    null,
    {
      operation_type: 'rent',
      property_type: ['apartment'],
      budget_max: 2_800_000,
      zones: ['Laureles', 'Estadio'],
      city: 'Medellín',
      urgency: 'high',
    },
    { tags: ['primer contacto'] },
  ),
  lead('Santiago Mejía', '+573104440202', 'new', 'web', 1, {
    operation_type: 'sale',
    property_type: ['apartment'],
    budget_min: 600_000_000,
    budget_max: 850_000_000,
    bedrooms_min: 3,
    zones: ['El Poblado'],
    city: 'Medellín',
  }),
  lead(null, '+573187770303', 'new', 'whatsapp', null, {}, { tags: ['sin nombre'] }),
  lead(
    'Valeria Zapata',
    '+573226660404',
    'qualified',
    'whatsapp',
    3,
    {
      operation_type: 'sale',
      property_type: ['house'],
      budget_max: 1_600_000_000,
      zones: ['Envigado', 'Loma del Escobero'],
      city: 'Envigado',
      urgency: 'medium',
    },
    {
      email: 'valeria.zapata@ejemplo.com',
      tags: ['familia', 'crédito aprobado'],
      conversationSummary:
        'Busca casa con jardín para familia de 4. Crédito hipotecario preaprobado con Bancolombia.',
    },
  ),
  lead(
    'Juan Pablo Arango',
    '+573005550505',
    'qualified',
    'referral',
    1,
    {
      operation_type: 'rent',
      budget_max: 3_500_000,
      zones: ['Sabaneta', 'Envigado'],
      bedrooms_min: 2,
    },
    { tags: ['referido'] },
  ),
  lead(
    'Natalia Herrera',
    '+573142220606',
    'contacted',
    'whatsapp',
    4,
    {
      operation_type: 'sale',
      property_type: ['apartment'],
      budget_max: 2_000_000_000,
      zones: ['Chapinero', 'Usaquén'],
      city: 'Bogotá',
    },
    { hasCriticalEscalation: true, tags: ['inversionista'] },
  ),
  lead(
    'Ricardo Salazar',
    '+573118880707',
    'contacted',
    'manual',
    1,
    {
      operation_type: 'rent',
      property_type: ['office'],
      budget_max: 9_000_000,
      zones: ['Ciudad del Río', 'El Poblado'],
    },
    { email: 'rsalazar@empresa.com.co', tags: ['empresa'] },
  ),
  lead(
    'Camila Ospina',
    '+573012340808',
    'interested',
    'whatsapp',
    3,
    {
      operation_type: 'rent',
      property_type: ['apartment'],
      budget_max: 2_500_000,
      zones: ['Laureles'],
      urgency: 'high',
    },
    {
      tags: ['estudiante', 'mascota'],
      conversationSummary: 'Estudiante de posgrado, tiene un gato. Quiere mudarse el próximo mes.',
    },
  ),
  lead('Felipe Correa', '+573209870909', 'interested', 'web', 4, {
    operation_type: 'sale',
    budget_max: 500_000_000,
    zones: ['Llanogrande', 'Rionegro'],
    property_type: ['land'],
  }),
  lead(
    'Andrea Montoya',
    '+573173331010',
    'negotiating',
    'whatsapp',
    1,
    {
      operation_type: 'sale',
      property_type: ['apartment'],
      budget_max: 800_000_000,
      zones: ['El Poblado'],
      bedrooms_min: 3,
    },
    {
      notes: 'Ofertó 740 millones. El propietario contesta el viernes.',
      tags: ['oferta enviada'],
      hasCriticalEscalation: true,
    },
  ),
  lead('Mauricio Giraldo', '+573156661111', 'negotiating', 'referral', 3, {
    operation_type: 'rent',
    property_type: ['commercial'],
    budget_max: 13_000_000,
  }),
  lead(
    'Laura Vanegas',
    '+573024441212',
    'won',
    'whatsapp',
    4,
    {
      operation_type: 'sale',
      property_type: ['house'],
      zones: ['Usaquén'],
    },
    { tags: ['cerrado'] },
  ),
  lead('Esteban Ramírez', '+573195551313', 'won', 'manual', 1, {
    operation_type: 'rent',
    zones: ['Ciudad Jardín'],
    city: 'Cali',
  }),
  lead(
    'Paula Andrea Toro',
    '+573137771414',
    'lost',
    'web',
    3,
    {
      operation_type: 'sale',
      budget_max: 300_000_000,
    },
    { notes: 'Presupuesto insuficiente para la zona que busca.' },
  ),
  lead('Sebastián Duque', '+573008881515', 'new', 'whatsapp', null, {
    operation_type: 'rent',
    property_type: ['apartment'],
    zones: ['Envigado'],
    city: 'Envigado',
  }),
  lead('Manuela Rendón', '+573214441616', 'qualified', 'whatsapp', 4, {
    operation_type: 'sale',
    property_type: ['apartment'],
    budget_max: 700_000_000,
    zones: ['Riomar'],
    city: 'Barranquilla',
  }),
  // Escribió con el número oculto (LID): sin celular guardado (marca «Sin celular»).
  lead(
    'Andrés Pérez Morales',
    null,
    'interested',
    'whatsapp',
    3,
    { operation_type: 'sale', property_type: ['apartment'], city: 'Medellín' },
    { tags: ['número oculto'] },
  ),
]

export type ConversationRow = Conversation

export const conversations: ConversationRow[] = []
export const messages: Message[] = []

const SCRIPT: [Message['role'], string][] = [
  ['user', 'Hola, buenas tardes. Vi un apartamento en su catálogo y quería más información 🙂'],
  [
    'assistant',
    '¡Hola! Con gusto te ayudo. ¿Buscas para compra o arriendo, y en qué zona te gustaría?',
  ],
  ['user', 'Para arriendo, en Laureles o cerca del estadio'],
  [
    'assistant',
    'Perfecto. ¿Cuál es tu presupuesto mensual aproximado y cuántas habitaciones necesitas?',
  ],
  ['user', 'Hasta 2.800.000 y con una habitación me sirve'],
  [
    'assistant',
    'Tengo un apartaestudio amoblado en Laureles por $2.300.000 + administración de $180.000. ¿Te gustaría ver fotos?',
  ],
  ['user', 'Sí por favor, ¿acepta mascotas?'],
  [
    'assistant',
    'Déjame confirmarlo con el propietario y te aviso. Mientras tanto, ¿qué día podrías visitarlo?',
  ],
  ['user', 'El sábado en la mañana'],
  ['assistant', 'Listo, te propongo el sábado a las 10:00 a. m. ¿Te queda bien?'],
  ['user', 'Perfecto, ahí estaré'],
  ['assistant', '¡Agendado! Te enviaré un recordatorio un día antes. 🗓️'],
]

/** Crea una conversación por lead; la del primer lead tiene historial largo (scroll infinito). */
for (const [i, l] of leads.entries()) {
  const convId = mockId()
  const count = i === 0 ? 72 : i % 3 === 0 ? 0 : 6 + (i % 5) * 2
  const start = now - (count + 4) * 25 * 60_000 - i * HOUR
  for (let k = 0; k < count; k++) {
    const line = SCRIPT[k % SCRIPT.length] ?? SCRIPT[0]
    if (!line) continue
    messages.push({
      id: mockId(),
      conversationId: convId,
      role: line[0],
      content: k >= SCRIPT.length ? `${line[1]} (${Math.floor(k / SCRIPT.length) + 1})` : line[1],
      whatsappMessageId: null,
      tokensUsed: line[0] === 'assistant' ? 120 + k : 0,
      createdAt: new Date(start + k * 25 * 60_000).toISOString(),
    })
  }
  const paused = i === 5 || i === 9
  // La del lead 5 la pausó el antiabuso (nota interna al final, nunca enviada al cliente).
  const abuse = i === 5 && count > 0
  if (abuse) {
    messages.push({
      id: mockId(),
      conversationId: convId,
      role: 'system',
      content:
        '🛡️ Nota interna (no se envió al cliente). Pausé al Empleado IA: 6 mensajes idénticos en 2 min, parece un bot ajeno o un error de envío. No se reanuda solo: revisa la conversación y enciende el interruptor «Empleado IA» del chat si es un cliente real. Los mensajes se siguen guardando.',
      whatsappMessageId: null,
      tokensUsed: 0,
      createdAt: new Date(start + count * 25 * 60_000).toISOString(),
    })
  }
  conversations.push({
    id: convId,
    tenantId: TENANT_ID,
    leadId: l.id,
    status: l.hasCriticalEscalation ? 'escalated' : 'active',
    botPaused: paused,
    botPausedAt: paused ? iso(-3 * HOUR) : null,
    botPausedReason: paused ? (abuse ? 'bot_detected' : 'manual') : null,
    startedAt: new Date(start).toISOString(),
    endedAt: null,
    lastMessageAt:
      count > 0 ? new Date(start + (abuse ? count : count - 1) * 25 * 60_000).toISOString() : null,
    messageCount: abuse ? count + 1 : count,
    createdAt: new Date(start).toISOString(),
    updatedAt: iso(-HOUR),
  })
}

/**
 * el segundo lead ya había escrito hace 6 días en una conversación que
 * se CERRÓ; la Bandeja lo muestra una sola vez y su hilo trae las dos con el separador.
 */
const returning = leads[1]
if (returning) {
  const convId = mockId()
  const start = now - 6 * DAY
  const OLD: [Message['role'], string][] = [
    ['user', 'Hola, ¿tienen apartamentos en arriendo en Envigado?'],
    ['assistant', '¡Hola! Sí, tenemos varias opciones. ¿Cuántas habitaciones necesitas?'],
    ['user', 'Dos habitaciones, pero lo estoy pensando. Les escribo luego'],
    ['assistant', 'Claro, aquí estaremos cuando quieras retomar. 🙂'],
  ]
  for (const [k, [role, content]] of OLD.entries()) {
    messages.push({
      id: mockId(),
      conversationId: convId,
      role,
      content,
      whatsappMessageId: null,
      tokensUsed: role === 'assistant' ? 110 : 0,
      createdAt: new Date(start + k * 20 * 60_000).toISOString(),
    })
  }
  conversations.push({
    id: convId,
    tenantId: TENANT_ID,
    leadId: returning.id,
    status: 'closed',
    botPaused: false,
    botPausedAt: null,
    botPausedReason: null,
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + DAY).toISOString(),
    lastMessageAt: new Date(start + 3 * 20 * 60_000).toISOString(),
    messageCount: OLD.length,
    createdAt: new Date(start).toISOString(),
    updatedAt: new Date(start + DAY).toISOString(),
  })
}

export interface PropertyViewRow {
  id: string
  leadId: string
  propertyId: string
  viewedAt: string
  source: string
  notes: string | null
}

export const propertyViews: PropertyViewRow[] = []
for (const [i, l] of leads.entries()) {
  const n = i % 4
  for (let k = 0; k < n; k++) {
    const p = properties[(i * 3 + k * 5) % properties.length]
    if (!p || propertyViews.some((v) => v.leadId === l.id && v.propertyId === p.id)) continue
    propertyViews.push({
      id: mockId(),
      leadId: l.id,
      propertyId: p.id,
      viewedAt: iso(-(k + 1) * 26 * HOUR - i * HOUR),
      source: k % 2 === 0 ? 'whatsapp_bot' : 'catalog',
      notes: null,
    })
  }
}
