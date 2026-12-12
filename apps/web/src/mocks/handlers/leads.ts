import {
  type LeadBoard,
  type LeadDetail,
  type LeadListItem,
  type LeadPropertyView,
  type LeadScoreBreakdown,
  type LeadStatus,
  leadCreateSchema,
  leadStatusMoveSchema,
  leadUpdateSchema,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import {
  appointments,
  compare,
  conversations,
  currentMemberId,
  errorJson,
  type LeadRow,
  leads,
  mockId,
  normalize,
  notFound,
  nowIso,
  okJson,
  paginate,
  properties,
  propertyViews,
  TENANT_ID,
  userRef,
} from './crm-seed'
import { openDataRequestBadge } from './data-rights'
import { contactLeads } from './inbox-state'
import { leadActivity, leadPeople } from './lead-activity'
import { leadConversationHandlers } from './lead-conversations'

const v1 = (path: string) => `${API_BASE}/v1${path}`

const STATUSES: LeadStatus[] = [
  'new',
  'qualified',
  'contacted',
  'interested',
  'negotiating',
  'won',
  'lost',
]

const leadConversations = (leadId: string) => conversations.filter((c) => c.leadId === leadId)

function toListItem(l: LeadRow): LeadListItem {
  const { hasCriticalEscalation, ...rest } = l
  return {
    ...rest,
    phoneHidden: !rest.phone && rest.channel === 'whatsapp',
    nameSource: rest.name ? 'agent' : null,
    profileName: null,
    overPlan: false,
    verified: true,
    verifiedAt: l.createdAt,
    verifiedVia: 'origin',
    // Los contactos solo se ven en la Bandeja y en su ficha.
    isContact: contactLeads.has(l.id),
    leadSince: contactLeads.has(l.id) ? null : l.createdAt,
    closeSuggestion: null,
    dataRequest: openDataRequestBadge(l.id),
    assignedUser: userRef(l.assignedTo),
    botPaused: leadConversations(l.id).some((c) => c.status !== 'closed' && c.botPaused),
    hasCriticalEscalation,
    // Un lead de ejemplo con 2 inasistencias para ver la insignia.
    noShowCount: l.id.endsWith('3') ? 2 : 0,
    noShowAlert: l.id.endsWith('3'),
    ...leadActivity(l),
  }
}

const STAGE_POINTS: Record<LeadStatus, number> = {
  new: 5,
  qualified: 15,
  contacted: 20,
  interested: 30,
  negotiating: 35,
  won: 40,
  lost: 0,
}

function scoreOf(l: LeadRow, views: number, appts: number): LeadScoreBreakdown {
  const p = l.preferences
  const profileFields = [l.name, l.email, p.operation_type, p.budget_max, p.zones?.length].filter(
    Boolean,
  ).length
  const hours = l.lastContactAt ? (Date.now() - Date.parse(l.lastContactAt)) / 3_600_000 : 999
  const parts = {
    stage: STAGE_POINTS[l.status],
    propertyViews: Math.min(views * 5, 15),
    appointments: Math.min(appts * 10, 20),
    profile: profileFields * 3,
    recency: hours < 24 ? 10 : hours < 72 ? 6 : hours < 168 ? 3 : 0,
  }
  const value = Math.min(
    100,
    Object.values(parts).reduce((a, b) => a + b, 0),
  )
  const label =
    value >= 80
      ? 'Muy alto'
      : value >= 60
        ? 'Alto'
        : value >= 40
          ? 'Medio'
          : value >= 20
            ? 'Bajo'
            : 'Muy bajo'
  return { value, label, parts }
}

function toDetail(l: LeadRow): LeadDetail {
  const views = propertyViews.filter((v) => v.leadId === l.id).length
  const appts = appointments.filter((a) => a.leadId === l.id).length
  return {
    ...toListItem(l),
    computedScore: scoreOf(l, views, appts),
    counts: {
      conversations: leadConversations(l.id).length,
      appointments: appts,
      propertyViews: views,
      openEscalations: l.hasCriticalEscalation ? 1 : 0,
    },
    handlers: leadPeople(l),
  }
}

function matchesAssigned(l: LeadRow, assigned: string | null): boolean {
  if (!assigned) return true
  if (assigned === 'unassigned') return l.assignedTo === null
  if (assigned === 'me') return l.assignedTo === currentMemberId()
  return l.assignedTo === assigned
}

function matchesSearch(l: LeadRow, search: string | null): boolean {
  if (!search) return true
  const hay = normalize(
    `${l.name ?? ''} ${l.phone ?? ''} ${l.channelHandle ?? ''} ${l.email ?? ''}`,
  )
  return (
    hay.includes(normalize(search)) || (l.phone ?? '').includes(search.replace(/\D/g, '') || '§')
  )
}

/** Filtro «Atendido por». */
const matchesHandled = (l: LeadRow, kind: string | null) =>
  !kind || leadActivity(l).handledBy?.kind === kind

const byRecent = (a: LeadRow, b: LeadRow) =>
  compare(b.lastContactAt ?? b.createdAt, a.lastContactAt ?? a.createdAt)

function toPropertyView(v: (typeof propertyViews)[number]): LeadPropertyView | null {
  const p = properties.find((x) => x.id === v.propertyId)
  if (!p) return null
  return {
    ...v,
    property: {
      id: p.id,
      title: p.title,
      address: p.address,
      price: p.price,
      rentPrice: p.rentPrice,
      images: p.images,
      operationType: p.operationType,
      status: p.status,
    },
  }
}

export const leadHandlers: HttpHandler[] = [
  http.get(v1('/leads/board'), async ({ request }) => {
    await delay(380)
    const url = new URL(request.url)
    const assigned = url.searchParams.get('assignedTo')
    const search = url.searchParams.get('search')
    const source = url.searchParams.get('source')
    const perColumn = Math.min(200, Number(url.searchParams.get('perColumn') ?? 50) || 50)
    const rows = leads
      .filter(
        (l) =>
          !contactLeads.has(l.id) &&
          matchesAssigned(l, assigned) &&
          matchesSearch(l, search) &&
          (!source || l.source === source) &&
          (!url.searchParams.get('channel') || l.channel === url.searchParams.get('channel')) &&
          matchesHandled(l, url.searchParams.get('handledBy')),
      )
      .sort(byRecent)
    const board: LeadBoard = {
      columns: STATUSES.map((status) => {
        const items = rows.filter((l) => l.status === status)
        return { status, total: items.length, items: items.slice(0, perColumn).map(toListItem) }
      }),
      urgent: rows.filter((l) => l.hasCriticalEscalation).map(toListItem),
    }
    return okJson(board)
  }),

  http.get(v1('/leads'), async ({ request }) => {
    await delay(320)
    const url = new URL(request.url)
    const q = url.searchParams
    const statuses = q.get('status')?.split(',').filter(Boolean)
    const sort = (q.get('sort') ?? 'lastContactAt') as keyof LeadRow
    const dir = q.get('order') === 'asc' ? 1 : -1
    const rows = leads
      .filter(
        (l) =>
          !contactLeads.has(l.id) &&
          (!statuses?.length || statuses.includes(l.status)) &&
          (!q.get('source') || l.source === q.get('source')) &&
          (!q.get('channel') || l.channel === q.get('channel')) &&
          (!q.get('tag') || l.tags.includes(q.get('tag') ?? '')) &&
          matchesAssigned(l, q.get('assignedTo')) &&
          matchesSearch(l, q.get('search')) &&
          matchesHandled(l, q.get('handledBy')),
      )
      .sort((a, b) => compare(a[sort], b[sort]) * dir || compare(a.id, b.id))
    return okJson(paginate(rows, url, toListItem))
  }),

  http.get(v1('/leads/:id'), async ({ params }) => {
    await delay(240)
    const l = leads.find((x) => x.id === params.id)
    return l ? okJson(toDetail(l)) : notFound('Lead')
  }),

  http.post(v1('/leads'), async ({ request }) => {
    await delay(650)
    const parsed = leadCreateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (leads.some((l) => l.phone === input.phone)) {
      return errorJson(409, 'CONFLICT', 'Ya existe un lead con ese teléfono')
    }
    const row: LeadRow = {
      id: mockId(),
      tenantId: TENANT_ID,
      phone: input.phone,
      channel: 'whatsapp',
      channelHandle: null,
      name: input.name ?? null,
      email: input.email ?? null,
      status: input.status,
      score: input.score,
      preferences: input.preferences,
      assignedTo: input.assignedTo ?? null,
      source: input.source,
      tags: input.tags,
      notes: input.notes ?? null,
      lastContactAt: null,
      conversationSummary: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      hasCriticalEscalation: false,
    }
    leads.unshift(row)
    return okJson(toDetail(row), 201)
  }),

  http.patch(v1('/leads/:id/status'), async ({ params, request }) => {
    await delay(420)
    const l = leads.find((x) => x.id === params.id)
    if (!l) return notFound('Lead')
    const parsed = leadStatusMoveSchema.safeParse(await request.json())
    if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Estado inválido')
    // Falla determinista para demostrar la reversión optimista.
    if (l.name?.includes('Error')) {
      return errorJson(409, 'INVALID_STATE', 'No se pudo mover el lead (simulado)')
    }
    l.status = parsed.data.status
    l.updatedAt = nowIso()
    return okJson(toDetail(l))
  }),

  http.patch(v1('/leads/:id'), async ({ params, request }) => {
    await delay(380)
    const l = leads.find((x) => x.id === params.id)
    if (!l) return notFound('Lead')
    const parsed = leadUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (input.phone && leads.some((x) => x.id !== l.id && x.phone === input.phone)) {
      return errorJson(409, 'CONFLICT', 'Ya existe un lead con ese teléfono')
    }
    Object.assign(l, input, { updatedAt: nowIso() })
    if ('name' in input) l.name = input.name ?? null
    if ('email' in input) l.email = input.email ?? null
    if ('notes' in input) l.notes = input.notes ?? null
    return okJson(toDetail(l))
  }),

  http.delete(v1('/leads/:id'), async ({ params }) => {
    await delay(400)
    const i = leads.findIndex((x) => x.id === params.id)
    if (i < 0) return notFound('Lead')
    leads.splice(i, 1)
    return okJson({ id: String(params.id), deleted: true as const })
  }),

  http.post(v1('/leads/:id/bot/:action'), async ({ params, request }) => {
    await delay(350)
    const l = leads.find((x) => x.id === params.id)
    if (!l) return notFound('Lead')
    const pause = params.action === 'pause'
    const body = pause ? ((await request.json().catch(() => ({}))) as { reason?: string }) : {}
    let affected = 0
    for (const c of leadConversations(l.id)) {
      if (c.status === 'closed') continue
      affected += 1
      c.botPaused = pause
      c.botPausedAt = pause ? nowIso() : null
      c.botPausedReason = pause ? body.reason || 'manual' : null
      c.updatedAt = nowIso()
    }
    return okJson({ leadId: l.id, botPaused: pause, conversationsAffected: affected })
  }),

  http.get(v1('/leads/:id/property-views'), async ({ params }) => {
    await delay(260)
    const items = propertyViews
      .filter((v) => v.leadId === params.id)
      .sort((a, b) => compare(b.viewedAt, a.viewedAt))
      .map(toPropertyView)
      .filter((v): v is LeadPropertyView => v !== null)
    return okJson({ items })
  }),

  http.post(v1('/leads/:id/property-views'), async ({ params, request }) => {
    await delay(380)
    const body = (await request.json()) as { propertyId?: string; source?: string }
    if (!leads.some((l) => l.id === params.id)) return notFound('Lead')
    if (!properties.some((p) => p.id === body.propertyId)) return notFound('Propiedad')
    let row = propertyViews.find((v) => v.leadId === params.id && v.propertyId === body.propertyId)
    if (row) {
      row.viewedAt = nowIso()
    } else {
      row = {
        id: mockId(),
        leadId: String(params.id),
        propertyId: String(body.propertyId),
        viewedAt: nowIso(),
        source: body.source ?? 'manual',
        notes: null,
      }
      propertyViews.push(row)
    }
    return okJson(toPropertyView(row), 201)
  }),

  http.delete(v1('/leads/:id/property-views/:propertyId'), async ({ params }) => {
    await delay(300)
    const i = propertyViews.findIndex(
      (v) => v.leadId === params.id && v.propertyId === params.propertyId,
    )
    if (i < 0) return notFound('Vista')
    const [removed] = propertyViews.splice(i, 1)
    return okJson({ id: removed?.id ?? '', deleted: true as const })
  }),

  // fusión manual entre canales (modo demo: vista previa y unión sin efectos reales).
  http.get(v1('/leads/:id/merges'), async ({ params }) => {
    await delay(150)
    return leads.some((x) => x.id === params.id) ? okJson({ items: [] }) : notFound('Lead')
  }),
  // Evidencia de autorizaciones (modo demo: sin registros).
  http.get(v1('/leads/:id/consents'), async ({ params }) =>
    leads.some((x) => x.id === params.id) ? okJson({ items: [] }) : notFound('Lead'),
  ),

  http.post(v1('/leads/:id/merge/preview'), async ({ params, request }) => {
    await delay(250)
    const body = (await request.json()) as { sourceLeadId?: string }
    const target = leads.find((x) => x.id === params.id)
    const source = leads.find((x) => x.id === body.sourceLeadId)
    if (!target || !source || target.id === source.id) return notFound('Lead')
    const side = (l: LeadRow) => ({
      id: l.id,
      name: l.name,
      phone: l.phone,
      channel: l.channel ?? 'whatsapp',
      channelHandle: l.channelHandle ?? null,
      status: l.status,
      score: l.score,
      createdAt: l.createdAt,
      lastContactAt: l.lastContactAt,
    })
    const convs = leadConversations(source.id)
    return okJson({
      target: side(target),
      source: side(source),
      moves: {
        conversations: convs.length,
        messages: convs.reduce((n, c) => n + c.messageCount, 0),
        appointments: 0,
        escalations: 0,
        propertyViews: 0,
        memory: false,
      },
      warnings:
        target.status !== source.status
          ? ['Estados distintos: se conserva el del cliente principal.']
          : [],
    })
  }),

  http.post(v1('/leads/:id/merge'), async ({ params, request }) => {
    await delay(500)
    const body = (await request.json()) as { sourceLeadId?: string }
    const i = leads.findIndex((x) => x.id === body.sourceLeadId)
    if (i < 0 || !leads.some((x) => x.id === params.id)) return notFound('Lead')
    leads.splice(i, 1)
    return okJson({
      leadId: String(params.id),
      mergedLeadId: String(body.sourceLeadId),
      moved: {
        conversations: 0,
        messages: 0,
        appointments: 0,
        escalations: 0,
        propertyViews: 0,
        memory: false,
      },
    })
  }),

  http.get(v1('/leads/:id/conversations'), async ({ params }) => {
    await delay(200)
    const items = leadConversations(String(params.id)).sort((a, b) =>
      compare(b.lastMessageAt ?? b.startedAt, a.lastMessageAt ?? a.startedAt),
    )
    return okJson({ items })
  }),
  // Mensajes de cada conversación y canales (módulo aparte por tamaño).
  ...leadConversationHandlers,
]
