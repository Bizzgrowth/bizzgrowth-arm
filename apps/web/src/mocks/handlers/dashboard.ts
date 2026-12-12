import type {
  AppointmentItem,
  AppointmentStatus,
  DashboardChatAnswer,
  DashboardChatMessage,
  DashboardStats,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { escalationCounts, recentEscalations } from './escalations'
import {
  apiError,
  daysAgo,
  hoursAgo,
  json,
  MOCK_TENANT_ID,
  MOCK_USER_IDS,
  minutesAgo,
  mockSessionUser,
  uuid,
  v1,
} from './shared-b'
import { userRef } from './users'

/**
 * Dashboard de demostración: KPI, citas de la semana y chat de datos.
 * Para ver el estado "IA no configurada": `localStorage.setItem('inmo-mock-ai', 'off')`.
 */

function mondayOfThisWeek(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

function weekStarts(n = 8): string[] {
  const monday = mondayOfThisWeek()
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(monday)
    d.setDate(d.getDate() - (n - 1 - i) * 7)
    return d.toISOString().slice(0, 10)
  })
}

const LEADS_12W = [17, 22, 18, 24, 21, 26, 19, 31, 28, 35, 33, 41]
const LEADS_PER_WEEK = LEADS_12W.slice(-8)
const APPTS_12W = [6, 9, 7, 11, 8, 12, 10, 9, 14, 13, 15, 11]
const PROPS_12W = [2, 1, 3, 0, 2, 4, 1, 2, 3, 1, 2, 3]

const APPT_SLOTS: { day: number; hour: number; min: number; status: AppointmentStatus }[] = [
  { day: 0, hour: 9, min: 0, status: 'completed' },
  { day: 0, hour: 15, min: 30, status: 'completed' },
  { day: 1, hour: 10, min: 0, status: 'completed' },
  { day: 2, hour: 11, min: 0, status: 'no_show' },
  { day: 2, hour: 16, min: 0, status: 'completed' },
  { day: 3, hour: 9, min: 30, status: 'confirmed' },
  { day: 3, hour: 14, min: 0, status: 'scheduled' },
  { day: 4, hour: 10, min: 30, status: 'pending_approval' },
  { day: 4, hour: 17, min: 0, status: 'confirmed' },
  { day: 5, hour: 9, min: 0, status: 'scheduled' },
  { day: 5, hour: 11, min: 30, status: 'confirmed' },
]

const APPT_PEOPLE = [
  { name: 'Juliana Pérez', phone: '+573001234567', property: 'Apartamento en Laureles con balcón' },
  {
    name: 'Andrés Felipe Mejía',
    phone: '+573148765432',
    property: 'Casa campestre en Llanogrande',
  },
  {
    name: 'María Camila Rojas',
    phone: '+573205558899',
    property: 'Apartaestudio amoblado en El Poblado',
  },
  {
    name: 'Tomás Zuluaga',
    phone: '+573122220099',
    property: 'Apartamento en Envigado, La Magnolia',
  },
  { name: 'Paula Andrea Cardona', phone: '+573159990011', property: 'Local comercial en Sabaneta' },
]

function weekAppointments(): AppointmentItem[] {
  const monday = mondayOfThisWeek()
  const todayIdx = (new Date().getDay() + 6) % 7
  // Siempre hay citas hoy: se agregan dos con hora relativa a "ahora".
  const slots = [
    ...APPT_SLOTS,
    { day: todayIdx, hour: -1, min: 0, status: 'confirmed' as AppointmentStatus },
    { day: todayIdx, hour: -2, min: 0, status: 'scheduled' as AppointmentStatus },
  ]
  return slots.map((s, i) => {
    let at: Date
    if (s.hour < 0) {
      at = new Date()
      at.setMinutes(0, 0, 0)
      at.setHours(Math.min(19, Math.max(8, at.getHours() + (s.hour === -1 ? 1 : 3))))
    } else {
      at = new Date(monday)
      at.setDate(at.getDate() + s.day)
      at.setHours(s.hour, s.min, 0, 0)
    }
    const p = APPT_PEOPLE[i % APPT_PEOPLE.length] ?? APPT_PEOPLE[0]
    const assigned = i % 2 === 0 ? MOCK_USER_IDS.agent : MOCK_USER_IDS.admin
    return {
      id: `c3f6a9b2-3333-4c4d-8e5f-${String(i + 1).padStart(12, '0')}`,
      tenantId: MOCK_TENANT_ID,
      leadId: `a1d4e7f0-1111-4a2b-8c3d-${String((i % 6) + 1).padStart(12, '0')}`,
      propertyId: null,
      scheduledAt: at.toISOString(),
      durationMinutes: 45,
      status: s.status,
      assignedTo: assigned,
      notes: null,
      reminder24hSent: true,
      reminder1hSent: false,
      ownerNotifiedAt: null,
      createdAt: daysAgo(3),
      updatedAt: daysAgo(1),
      lead: {
        id: `a1d4e7f0-1111-4a2b-8c3d-${String((i % 6) + 1).padStart(12, '0')}`,
        name: p?.name ?? null,
        phone: p?.phone ?? '+573000000000',
        channel: 'whatsapp' as const,
        avatarUrl: null,
      },
      property: {
        id: `b2e5f8a1-2222-4b3c-9d4e-${String((i % 4) + 1).padStart(12, '0')}`,
        title: p?.property ?? 'Inmueble',
        address: null,
        propertyCode: `PROP-000${10 + (i % 9)}`,
        coverImage: null,
        status: 'active',
      },
      assignedUser: userRef(assigned),
      propertyUnavailable: false,
    }
  })
}

function stats(): DashboardStats {
  const esc = escalationCounts()
  const appts = weekAppointments()
  const today = new Date().toDateString()
  const weeks = weekStarts()
  const recent = recentEscalations()
  return {
    generatedAt: new Date().toISOString(),
    timezone: 'America/Bogota',
    properties: {
      total: 58,
      active: 47,
      forSale: 29,
      forRent: 18,
      saleValue: 18_640_000_000,
      monthlyRentValue: 52_300_000,
      byType: { apartment: 27, house: 12, commercial: 8, office: 6, land: 5, warehouse: 2 },
    },
    leads: {
      total: 412,
      newLast30d: 137,
      newPrevious30d: 118,
      trendPct: 16.1,
      won: 23,
      lost: 41,
      conversionRate: 35.9,
      avgScore: 64,
      uncontacted: 12,
      byStatus: {
        new: 38,
        qualified: 64,
        contacted: 92,
        interested: 71,
        negotiating: 26,
        won: 23,
        lost: 41,
      },
      bySource: {
        whatsapp: 41,
        web: 9,
        manual: 6,
        referral: 4,
        instagram: 7,
        messenger: 2,
        advisor: 3,
      },
      byWeek: weeks.map((weekStart, i) => ({ weekStart, count: LEADS_PER_WEEK[i] ?? 0 })),
    },
    appointments: {
      today: appts.filter((a) => new Date(a.scheduledAt).toDateString() === today).length,
      thisWeek: appts.filter((a) => a.status !== 'cancelled').length,
      upcoming: appts.filter((a) => new Date(a.scheduledAt).getTime() > Date.now()).length,
      pendingApproval: appts.filter((a) => a.status === 'pending_approval').length,
    },
    escalations: { ...esc, byPriority: { normal: 3, high: 2, critical: esc.critical } },
    recentLeads: [
      {
        id: 'a1d4e7f0-1111-4a2b-8c3d-000000000006',
        name: 'Jorge Iván Restrepo',
        phone: '+573187001122',
        channel: 'whatsapp',
        avatarUrl: null,
        status: 'new',
        createdAt: minutesAgo(18),
      },
    ],
    recentActivity: [
      ...recent.map((e) => ({
        type: 'escalation' as const,
        id: e.id,
        title: `${e.ticketNumber} · ${e.lead?.name ?? 'Cliente'}`,
        at: e.createdAt,
      })),
      {
        type: 'lead',
        id: 'a1d4e7f0-1111-4a2b-8c3d-000000000006',
        title: 'Nuevo lead por WhatsApp: Jorge Iván Restrepo',
        at: minutesAgo(18),
      },
      {
        type: 'appointment',
        id: 'c3f6a9b2-3333-4c4d-8e5f-000000000006',
        title: 'Visita confirmada · Apartamento en Envigado',
        at: minutesAgo(55),
      },
      {
        type: 'lead',
        id: 'a1d4e7f0-1111-4a2b-8c3d-000000000005',
        title: 'Daniela Arango pasó a Negociando',
        at: hoursAgo(3),
      },
      {
        type: 'appointment',
        id: 'c3f6a9b2-3333-4c4d-8e5f-000000000008',
        title: 'Visita por aprobar del propietario · Local en Sabaneta',
        at: hoursAgo(5),
      },
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 8) as DashboardStats['recentActivity'],
    trends: {
      weeks: weekStarts(12),
      leads: LEADS_12W,
      appointments: APPTS_12W,
      properties: PROPS_12W,
    },
    upcomingAppointments: appts
      .filter(
        (a) =>
          ['scheduled', 'confirmed', 'pending_approval'].includes(a.status) &&
          new Date(a.scheduledAt).getTime() + a.durationMinutes * 60_000 >= Date.now(),
      )
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
      .slice(0, 5)
      .map((a) => ({
        id: a.id,
        scheduledAt: a.scheduledAt,
        durationMinutes: a.durationMinutes,
        status: a.status,
        leadId: a.lead.id,
        leadName: a.lead.name,
        phone: a.lead.phone,
        leadChannel: a.lead.channel,
        avatarUrl: a.lead.avatarUrl,
        propertyTitle: a.property?.title ?? null,
      })),
  }
}

// --- Chat de datos ------------------------------------------------------------------------

const history: DashboardChatMessage[] = []

function answerFor(q: string): DashboardChatAnswer {
  const t = q.toLowerCase()
  if (t.includes('lead')) {
    return {
      response:
        'Esta semana llegaron 41 leads nuevos, 8 más que la semana pasada. WhatsApp sigue siendo el canal principal (78 %).',
      query:
        "SELECT source, count(*) AS leads\nFROM leads\nWHERE created_at >= date_trunc('week', now())\nGROUP BY source\nORDER BY leads DESC",
      columns: ['source', 'leads'],
      rows: [
        { source: 'whatsapp', leads: 32 },
        { source: 'web', leads: 6 },
        { source: 'referral', leads: 3 },
      ],
    }
  }
  if (t.includes('cita') || t.includes('visita')) {
    return {
      response: 'Mañana tienes 3 visitas confirmadas. La primera es a las 9:30 a. m. en Laureles.',
      query:
        "SELECT a.scheduled_at, l.name AS cliente, p.title AS inmueble\nFROM appointments a\nJOIN leads l ON l.id = a.lead_id\nLEFT JOIN properties p ON p.id = a.property_id\nWHERE a.status = 'confirmed'\n  AND a.scheduled_at::date = (now() + interval '1 day')::date\nORDER BY a.scheduled_at",
      columns: ['scheduled_at', 'cliente', 'inmueble'],
      rows: [
        { scheduled_at: '09:30', cliente: 'Juliana Pérez', inmueble: 'Apartamento en Laureles' },
        { scheduled_at: '14:00', cliente: 'Tomás Zuluaga', inmueble: 'Apartamento en Envigado' },
        { scheduled_at: '17:00', cliente: 'Paula Cardona', inmueble: 'Local en Sabaneta' },
      ],
    }
  }
  if (t.includes('valor') || t.includes('portafolio') || t.includes('venta')) {
    return {
      response:
        'El portafolio activo en venta suma $ 18.640 millones en 29 inmuebles. El ticket promedio es de $ 643 millones.',
      query:
        "SELECT count(*) AS inmuebles, sum(price) AS valor_total, round(avg(price)) AS promedio\nFROM properties\nWHERE status = 'active' AND is_for_sale",
      columns: ['inmuebles', 'valor_total', 'promedio'],
      rows: [{ inmuebles: 29, valor_total: 18640000000, promedio: 642758621 }],
    }
  }
  if (t.includes('barrio') || t.includes('zona')) {
    return {
      response: 'El Poblado concentra la mayor oferta activa, seguido de Laureles y Envigado.',
      query:
        "SELECT zone AS barrio, count(*) AS propiedades\nFROM properties\nWHERE status = 'active'\nGROUP BY zone\nORDER BY propiedades DESC\nLIMIT 5",
      columns: ['barrio', 'propiedades'],
      rows: [
        { barrio: 'El Poblado', propiedades: 14 },
        { barrio: 'Laureles', propiedades: 9 },
        { barrio: 'Envigado', propiedades: 8 },
        { barrio: 'Sabaneta', propiedades: 6 },
        { barrio: 'Llanogrande', propiedades: 4 },
      ],
    }
  }
  return {
    response:
      'Puedo ayudarte con cifras de leads, citas, propiedades y escalaciones. Por ejemplo: "¿cuántas escalaciones críticas hay abiertas?"',
    query: null,
    columns: [],
    rows: [],
  }
}

const aiOff = () => {
  try {
    return localStorage.getItem('inmo-mock-ai') === 'off'
  } catch {
    return false
  }
}

export const dashboardHandlers: HttpHandler[] = [
  http.get(v1('/dashboard/stats'), async () => {
    await delay(450)
    return json(stats())
  }),

  http.get(v1('/appointments/calendar'), async ({ request }) => {
    await delay(300)
    const url = new URL(request.url)
    const from = Date.parse(url.searchParams.get('from') ?? '')
    const to = Date.parse(url.searchParams.get('to') ?? '')
    const items = weekAppointments().filter((a) => {
      const t = Date.parse(a.scheduledAt)
      return (Number.isNaN(from) || t >= from) && (Number.isNaN(to) || t < to)
    })
    return json({ items })
  }),

  http.get(v1('/dashboard/chat/history'), async () => {
    await delay(250)
    return json({ messages: history.slice(-50) })
  }),

  http.delete(v1('/dashboard/chat/history'), async () => {
    await delay(250)
    const deleted = history.length
    history.length = 0
    return json({ deleted })
  }),

  http.post(v1('/dashboard/chat'), async ({ request }) => {
    await delay(1300)
    if (aiOff()) {
      return apiError(503, 'INTEGRATION_NOT_CONFIGURED', 'La IA no está configurada')
    }
    if (!mockSessionUser()) return apiError(401, 'UNAUTHORIZED', 'Sin sesión')
    const body = (await request.json()) as { message?: string }
    const message = body.message?.trim() ?? ''
    if (!message) return apiError(400, 'VALIDATION_ERROR', 'Escribe una pregunta')
    const answer = answerFor(message)
    const now = new Date().toISOString()
    history.push(
      { id: uuid(), role: 'user', content: message, sqlQuery: null, createdAt: now },
      {
        id: uuid(),
        role: 'assistant',
        content: answer.response,
        sqlQuery: answer.query,
        createdAt: now,
      },
    )
    return json(answer)
  }),
]
