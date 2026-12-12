import {
  type AppointmentItem,
  type AppointmentStatus,
  appointmentApprovalSchema,
  appointmentCancelSchema,
  appointmentCompleteSchema,
  appointmentCreateSchema,
  appointmentUpdateSchema,
  DAY_LABELS,
  needsPropertyUnavailableNotice,
} from '@inmobiliaria/contracts'
import { delay, type HttpHandler, http } from 'msw'
import { API_BASE } from '@/lib/env'
import {
  type AppointmentRow,
  appointments,
  compare,
  currentMemberId,
  errorJson,
  leads,
  mockId,
  notFound,
  nowIso,
  okJson,
  owners,
  paginate,
  properties,
  TENANT_ID,
  userRef,
} from './crm-seed'

const v1 = (path: string) => `${API_BASE}/v1${path}`

function toItem(a: AppointmentRow): AppointmentItem {
  const lead = leads.find((l) => l.id === a.leadId)
  const p = properties.find((x) => x.id === a.propertyId)
  const property = p ? { status: p.status } : null
  return {
    ...a,
    propertyUnavailable: needsPropertyUnavailableNotice({ ...a, property }),
    lead: {
      id: a.leadId,
      name: lead?.name ?? null,
      phone: lead ? lead.phone : '+570000000000',
      channel: 'whatsapp' as const,
      avatarUrl: null,
    },
    property: p
      ? {
          id: p.id,
          title: p.title,
          address: p.address,
          propertyCode: p.propertyCode,
          coverImage: p.images[0] ?? null,
          status: p.status,
        }
      : null,
    assignedUser: userRef(a.assignedTo),
  }
}

function matchesAgent(a: AppointmentRow, agent: string | null) {
  if (!agent) return true
  if (agent === 'unassigned') return a.assignedTo === null
  if (agent === 'me') return a.assignedTo === currentMemberId()
  return a.assignedTo === agent
}

const statusList = (raw: string | null) =>
  raw ? (raw.split(',').filter(Boolean) as AppointmentStatus[]) : null

/** Hora local de Bogotá (UTC−5, sin horario de verano). */
function bogotaParts(iso: string) {
  const d = new Date(Date.parse(iso) - 5 * 3_600_000)
  const hhmm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
  return { dow: d.getUTCDay(), hhmm }
}

const toMin = (t: string) => {
  const [h = 0, m = 0] = t.split(':').map(Number)
  return h * 60 + m
}

function ownerOf(propertyId: string | null | undefined) {
  const p = properties.find((x) => x.id === propertyId)
  return p?.ownerId ? owners.find((o) => o.id === p.ownerId) : undefined
}

const slotsOf = (owner: NonNullable<ReturnType<typeof ownerOf>>) =>
  owner.availability
    .filter((s) => s.isActive)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime))
    .map((s) => ({
      day: DAY_LABELS[s.dayOfWeek] ?? '',
      dayOfWeek: s.dayOfWeek,
      start: s.startTime,
      end: s.endTime,
    }))

const RULES: Record<string, readonly AppointmentStatus[]> = {
  confirm: ['scheduled', 'pending_approval'],
  complete: ['scheduled', 'confirmed'],
  'no-show': ['scheduled', 'confirmed'],
  cancel: ['scheduled', 'confirmed', 'pending_approval', 'escalated'],
  approval: ['pending_approval'],
}

const INVALID: Record<string, string> = {
  confirm: 'Solo se pueden confirmar citas agendadas o pendientes de aprobación',
  complete: 'Solo se pueden completar citas agendadas o confirmadas',
  'no-show': 'Solo se puede registrar inasistencia en citas agendadas o confirmadas',
  cancel: 'La cita ya está cerrada o cancelada',
  approval: 'La cita no está pendiente de aprobación',
}

export const appointmentHandlers: HttpHandler[] = [
  http.get(v1('/appointments'), async ({ request }) => {
    await delay(320)
    const url = new URL(request.url)
    const q = url.searchParams
    const statuses = statusList(q.get('status'))
    const from = q.get('dateFrom')
    const to = q.get('dateTo')
    const rows = appointments.filter(
      (a) =>
        (!statuses || statuses.includes(a.status)) &&
        matchesAgent(a, q.get('assignedTo')) &&
        (!q.get('leadId') || a.leadId === q.get('leadId')) &&
        (!q.get('propertyId') || a.propertyId === q.get('propertyId')) &&
        (!from || a.scheduledAt >= new Date(from).toISOString()) &&
        (!to || a.scheduledAt <= new Date(to).toISOString()),
    )
    const sort = (q.get('sort') ?? 'scheduledAt') as 'scheduledAt' | 'createdAt'
    const dir = q.get('order') === 'desc' ? -1 : 1
    rows.sort((a, b) => compare(a[sort], b[sort]) * dir || compare(a.id, b.id))
    return okJson(paginate(rows.map(toItem), url))
  }),

  http.get(v1('/appointments/calendar'), async ({ request }) => {
    await delay(300)
    const q = new URL(request.url).searchParams
    const from = q.get('from')
    const to = q.get('to')
    if (!from || !to || Date.parse(to) <= Date.parse(from)) {
      return errorJson(400, 'VALIDATION_ERROR', '`to` debe ser posterior a `from`')
    }
    const statuses = statusList(q.get('status'))
    const items = appointments
      .filter(
        (a) =>
          Date.parse(a.scheduledAt) >= Date.parse(from) &&
          Date.parse(a.scheduledAt) < Date.parse(to) &&
          (!statuses || statuses.includes(a.status)) &&
          matchesAgent(a, q.get('assignedTo')),
      )
      .sort((a, b) => compare(a.scheduledAt, b.scheduledAt))
      .slice(0, 500)
      .map(toItem)
    return okJson({ items })
  }),

  http.get(v1('/appointments/:id'), async ({ params }) => {
    await delay(220)
    const a = appointments.find((x) => x.id === params.id)
    return a ? okJson(toItem(a)) : notFound('Cita')
  }),

  http.post(v1('/appointments'), async ({ request }) => {
    await delay(650)
    const parsed = appointmentCreateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const input = parsed.data
    if (!leads.some((l) => l.id === input.leadId)) {
      return errorJson(400, 'VALIDATION_ERROR', 'Lead no encontrado')
    }
    let status: AppointmentStatus = input.status
    const owner = ownerOf(input.propertyId)
    if (owner?.requiresVisitApproval && !input.skipOwnerApproval) {
      const slots = slotsOf(owner)
      const { dow, hhmm } = bogotaParts(input.scheduledAt)
      const start = toMin(hhmm)
      const inside =
        slots.length === 0 ||
        slots.some(
          (s) =>
            s.dayOfWeek === dow &&
            toMin(s.start) <= start &&
            start + input.durationMinutes <= toMin(s.end),
        )
      if (!inside) {
        return errorJson(409, 'CONFLICT', 'El propietario no está disponible en ese horario', {
          requiresApproval: true,
          availableSlots: slots,
        })
      }
      status = 'pending_approval'
    }
    const row: AppointmentRow = {
      id: mockId(),
      tenantId: TENANT_ID,
      leadId: input.leadId,
      propertyId: input.propertyId ?? null,
      scheduledAt: new Date(input.scheduledAt).toISOString(),
      durationMinutes: input.durationMinutes,
      status,
      assignedTo: input.assignedTo ?? null,
      notes: input.notes ?? null,
      reminder24hSent: false,
      reminder1hSent: false,
      ownerNotifiedAt: status === 'pending_approval' ? nowIso() : null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    appointments.push(row)
    return okJson(toItem(row), 201)
  }),

  http.patch(v1('/appointments/:id'), async ({ params, request }) => {
    await delay(450)
    const a = appointments.find((x) => x.id === params.id)
    if (!a) return notFound('Cita')
    const parsed = appointmentUpdateSchema.safeParse(await request.json())
    if (!parsed.success) {
      return errorJson(400, 'VALIDATION_ERROR', 'Datos inválidos', parsed.error.issues)
    }
    const { scheduledAt, notes, ...rest } = parsed.data
    Object.assign(a, rest, { updatedAt: nowIso() })
    if (scheduledAt) {
      a.scheduledAt = new Date(scheduledAt).toISOString()
      a.reminder24hSent = false
      a.reminder1hSent = false
    }
    if (notes !== undefined) a.notes = notes ?? null
    return okJson(toItem(a))
  }),

  http.post(v1('/appointments/:id/:action'), async ({ params, request }) => {
    await delay(420)
    const action = String(params.action)
    const allowed = RULES[action]
    const a = appointments.find((x) => x.id === params.id)
    if (!a) return notFound('Cita')
    if (!allowed) return notFound('Acción')
    if (!allowed.includes(a.status))
      return errorJson(409, 'INVALID_STATE', INVALID[action] ?? 'Transición no permitida')
    const body: unknown = await request.json().catch(() => ({}))

    switch (action) {
      case 'confirm':
        a.status = 'confirmed'
        break
      case 'no-show':
        a.status = 'no_show'
        break
      case 'complete': {
        const { notes } = appointmentCompleteSchema.parse(body ?? {})
        a.status = 'completed'
        if (notes) a.notes = a.notes ? `${a.notes}\n\n${notes}` : notes
        break
      }
      case 'cancel': {
        const { reason } = appointmentCancelSchema.parse(body ?? {})
        a.status = 'cancelled'
        if (reason)
          a.notes = a.notes ? `${a.notes}\n\nCancelada: ${reason}` : `Cancelada: ${reason}`
        break
      }
      case 'approval': {
        const parsed = appointmentApprovalSchema.safeParse(body)
        if (!parsed.success) return errorJson(400, 'VALIDATION_ERROR', 'Decisión inválida')
        a.status = parsed.data.decision === 'approve' ? 'scheduled' : 'cancelled'
        if (parsed.data.notes)
          a.notes = a.notes ? `${a.notes}\n\n${parsed.data.notes}` : parsed.data.notes
        break
      }
    }
    a.updatedAt = nowIso()
    return okJson(toItem(a))
  }),
]
